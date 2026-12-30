// Chapter 4, part d (P4 of the chain migration): check-nuget-manager.mjs moved in nearly as it was (ctx.record keeps each old check(...)).
// 4.28 sets the check's solution up on Contoso: Shop.Legacy (net472 with NETStandard.Library 1.6.1: the transitive System.Net.Http and
// System.Text.RegularExpressions 4.3.0, vulnerable), other versions in Shop.Worker (packages to consolidate), Newtonsoft.Json 12.0.1
// (vulnerable), WindowsAzure.Storage 9.3.3 (deprecated), Serilog 4.2.0 and Microsoft.AspNetCore.TestHost 8.0.0 (a long unbreakable
// description) in Shop.Core. 4.29-4.33 are the check's parts on the solution's NuGet manager; 4.34 puts the sample back (whatever failed
// before it) and restores. The window's size changes in 4.31 and 4.32 are undone by the steps themselves.
import { existsSync, readFileSync } from 'node:fs';
import { csharpSettled, fresh, recorded, runIn, sampleText } from '../steps-lib.mjs';
import { removeWhenFree, writeWhenFree } from '../helpers/p4.mjs';

const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
const cpmLib = () => import('../../cpm-lib.mjs');
const SHOP_CORE = 'src/Shop.Core/Shop.Core.csproj';
const WORKER = 'src/Shop.Worker/Shop.Worker.csproj';
const LEGACY = 'src/Shop.Legacy/Shop.Legacy.csproj';
const SLNX = 'Contoso.slnx';
const PACKAGES = [['Newtonsoft.Json', '12.0.1'], ['WindowsAzure.Storage', '9.3.3'], ['Serilog', '4.2.0'], ['Microsoft.AspNetCore.TestHost', '8.0.0']];

/** The solution's NuGet manager: the open one, else opened from the palette */
async function solutionManager(ctx) {
    // one look: a manager left open by the step before is loaded already (3 s of looking cost every step that starts without one)
    const open = await ctx.L.findFrame(ctx.win, /Browse\s+Installed\s+Updates/, 0.5).catch(() => undefined);
    if (open) return open;
    await ctx.L.clearToasts(ctx.win);
    return ctx.L.openNuGetManager(ctx.win);
}
/** The Installed tab with the top-level packages listed */
async function installed(ctx, manager) {
    await manager.getByRole('tab', { name: 'Installed' }).click();
    await manager.getByText(/Top-level packages \(\d+\)/).waitFor({ timeout: 90000 });
}
/** A restore's output without the vulnerability warnings the old packages bring (NU1903 and the like): its errors and the rest, cut */
const problems = out => (out ?? '').split(/\r?\n/).filter(line => line.trim() && !/warning NU19\d\d/.test(line)).join(' | ').slice(-1500);
/** A restore that succeeded, or failed only with NuGet's downgrade error NU1605 (Shop.Worker's Serilog 4.1.0 below Shop.Core's 4.2.0) */
const restoreOk = restore => restore?.code === 0 || (!!restore && (restore.out ?? '').split(/\r?\n/).filter(l => /\berror\b/.test(l)).every(l => /NU1605/.test(l)));
const bodyText = manager => manager.locator('body').innerText({ timeout: 1000 }).catch(() => '');
const waitText = (ctx, manager, re, seconds = 60) => ctx.waitFor(async () => re.test(await bodyText(manager)), seconds, 1000);

/** The package list's scroll container (the nearest ancestor of a row that scrolls) and the page's scroll position */
const listScroll = row => row.evaluate(e => {
    let box = e.parentElement;
    while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    return { top: box?.scrollTop ?? -1, height: box?.clientHeight ?? 0, scrollHeight: box?.scrollHeight ?? 0, width: box?.clientWidth ?? 0, page: document.scrollingElement.scrollTop };
});
const resetScroll = row => row.evaluate(e => { let box = e.parentElement; while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement; if (box) box.scrollTop = 0; });
/** The window's size (Electron's BrowserWindow) */
const setWindowSize = (ctx, width, height) => ctx.app.evaluate(({ BrowserWindow }, [w, h]) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setSize(w, h); }, [width, height]);
const windowSize = ctx => ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());

export default {
    id: 4, title: 'NuGet', from: 'checkpoint-2',
    steps: [
        {
            id: '4.28', title: 'The NuGet manager\'s solution: Shop.Legacy (net472), other versions in Shop.Worker, old, vulnerable and deprecated packages in Shop.Core; restored', budget: 600,
            tour: {
                do: 'Add **Shop.Legacy** (net472, NETStandard.Library 1.6.1) to Contoso.slnx; give Shop.Worker Newtonsoft.Json 13.0.1, Serilog 4.1.0 and Microsoft.AspNetCore.TestHost 8.0.1; `dotnet add` Newtonsoft.Json 12.0.1, WindowsAzure.Storage 9.3.3, Serilog 4.2.0 and Microsoft.AspNetCore.TestHost 8.0.0 to Shop.Core; `dotnet restore`.',
                expect: 'The solution restores.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await writeWhenFree(ctx, LEGACY, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="NETStandard.Library" Version="1.6.1" />\n  </ItemGroup>\n</Project>\n').catch(async () => {
                    const { mkdirSync } = await import('node:fs');
                    mkdirSync(ctx.at('src/Shop.Legacy'), { recursive: true });
                    await writeWhenFree(ctx, LEGACY, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="NETStandard.Library" Version="1.6.1" />\n  </ItemGroup>\n</Project>\n');
                });
                await writeWhenFree(ctx, SLNX, read(ctx, SLNX).replace('    <Project Path="src/Shop.Generators/', '    <Project Path="src/Shop.Legacy/Shop.Legacy.csproj" />\n    <Project Path="src/Shop.Generators/'));
                // other versions in Shop.Worker: packages to consolidate
                await writeWhenFree(ctx, WORKER, read(ctx, WORKER).replace('    <PackageReference Include="Microsoft.Extensions.Hosting" Version="10.0.11" />',
                    ['Microsoft.Extensions.Hosting" Version="10.0.11', 'Newtonsoft.Json" Version="13.0.1', 'Serilog" Version="4.1.0', 'Microsoft.AspNetCore.TestHost" Version="8.0.1'].map(p => `    <PackageReference Include="${p}" />`).join('\n')));
                // (`dotnet add package` restores Shop.Core and then writes its .csproj; on Windows it failed (exit 1, CI 52580225804) while the
                // C# server restored and loaded Shop.Worker and Shop.Core after the edits above and the manager's `dotnet list` read them: a
                // failed add runs again once the C# server is quiet, up to twice, as the extension's own add does on a file in use)
                ctx.state.added = [];
                for (const [id, version] of PACKAGES) {
                    const add = () => runIn(ctx, 'dotnet', ['add', SHOP_CORE, 'package', id, '--version', version], { seconds: 300 });
                    let added = await add();
                    for (let again = 0; again < 2 && added.code !== 0; again++) {
                        ctx.note(`dotnet add ${id} failed (${added.code}), again: ${problems(added.out)}`);
                        await csharpSettled(ctx, 120);
                        added = await add();
                    }
                    ctx.state.added.push(`${id} ${version}: ${added.code}${added.code === 0 ? '' : ` ${problems(added.out).slice(-400)}`}`);
                }
                // (the extension and the C# server restore the edited projects too: a restore that ran into theirs is run again, up to twice.
                // NU1605 always comes (Shop.Worker's Serilog 4.1.0, see 4.28/restored), so it is any other error that says the restores met:
                // Windows CI 51841314562 had "Cannot create a file when that file already exists" from NuGet.targets beside it)
                const restore = () => runIn(ctx, 'dotnet', ['restore', SLNX, '-v', 'q', '-nologo'], { seconds: 600 });
                ctx.state.restore = await restore();
                for (let again = 0; again < 2 && !restoreOk(ctx.state.restore); again++) {
                    ctx.note(`the restore failed (${ctx.state.restore.code}), again: ${problems(ctx.state.restore.out)}`);
                    await csharpSettled(ctx, 120);
                    ctx.state.restore = await restore();
                }
            },
            expect: [{
                id: '4.28/restored',
                check: async ctx => ({
                    // (Shop.Worker pins Serilog 4.1.0 below Shop.Core's 4.2.0: NuGet's downgrade error NU1605 for it, as the check's restore had and
                    // did not look at; any other error fails)
                    ok: restoreOk(ctx.state.restore) && PACKAGES.every(([id, version]) => read(ctx, SHOP_CORE).includes(`Include="${id}" Version="${version}"`)) && read(ctx, SLNX).includes('Shop.Legacy'),
                    detail: `${JSON.stringify(ctx.state.added)} restore exit ${ctx.state.restore?.code}: ${problems(ctx.state.restore?.out)}; Shop.Legacy in the slnx: ${read(ctx, SLNX).includes('Shop.Legacy')}; Shop.Core: ${read(ctx, SHOP_CORE).match(/<PackageReference [^>]*>/g)?.join(' ')}`,
                }),
            }],
        },
        {
            id: '4.29', title: 'The manager on Installed: authors, the vulnerable and deprecated labels and details, the Vulnerable and Deprecated filters, Updates, Refresh; no unsafe-eval', budget: 360,
            tour: {
                do: 'Run **.NET: Open NuGet Package Manager for Solution**, **Installed**; click **Newtonsoft.Json**, **WindowsAzure.Storage**; tick **Vulnerable**, then **Deprecated**; **Updates**; **Installed**, **Refresh**.',
                expect: 'Serilog shows its authors (no "by Unknown"); Newtonsoft.Json "vulnerable: high" with the advisory links, WindowsAzure.Storage "deprecated" naming the replacement; each filter narrows the list; Updates shows the labels; after Refresh they come back.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const { until } = await cpmLib();
                await fresh(ctx);
                const tree = await ctx.tree();
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
                ctx.record('the-solution-explorer-has-rows', await tree.locator('[data-vscode-context]').count() > 0);
                const csp = async frame => frame.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content', { timeout: 3000 }).catch(() => undefined);
                const treeCsp = await csp(tree);
                ctx.record('the-solution-explorer-allows-no-unsafe-eval', !!treeCsp && !/unsafe-eval/.test(treeCsp), String(treeCsp));

                const manager = await solutionManager(ctx);
                ctx.record('the-manager-opens', !!manager);
                if (!manager) return;
                const managerCsp = await csp(manager);
                ctx.record('the-manager-allows-no-unsafe-eval', !!managerCsp && !/unsafe-eval/.test(managerCsp), String(managerCsp));
                await installed(ctx, manager);

                // authors
                await waitText(ctx, manager, /Serilogby /);
                const text = await manager.locator('body').innerText();
                ctx.record('serilog-shows-its-authors', /Serilogby \S/.test(text), text.slice(0, 600));
                ctx.record('no-by-unknown', !/by Unknown/.test(text));

                // labels, a few seconds after the lists open
                ctx.record('newtonsoft-json-is-labelled-vulnerable-high', await waitText(ctx, manager, /Newtonsoft\.Json[\s\S]{0,400}?vulnerable: high/i), (await bodyText(manager)).slice(0, 800));
                ctx.record('windowsazure-storage-is-labelled-deprecated', await waitText(ctx, manager, /WindowsAzure\.Storage[\s\S]{0,1500}?deprecated/i));

                // details: the advisory links and the alternative
                await manager.getByText('Newtonsoft.Json', { exact: true }).first().click();
                const links = () => manager.locator('a[href*="advisories"], a[href*="GHSA"]').count();
                ctx.record('the-details-of-newtonsoft-json-list-the-advisory-links', await until(win, async () => await links() > 0, 15), (await bodyText(manager)).slice(-800));
                await manager.getByText('WindowsAzure.Storage', { exact: true }).first().click();
                const replacementNamed = details => /(use|instead)[\s\S]{0,80}Azure\.Storage|Azure\.Storage\.Common/i.test(details) && /deprecated/i.test(details);
                ctx.record('the-details-of-windowsazure-storage-name-the-replacement', await until(win, async () => replacementNamed(await manager.locator('body').innerText({ timeout: 1000 })), 15), (await bodyText(manager)).slice(-800));

                // the filter checkboxes
                const countItems = async () => (await manager.getByText(/Top-level packages \((\d+)\)/).first().innerText()).match(/\d+/)[0];
                const all = await countItems();
                await manager.getByText('Vulnerable', { exact: true }).click();
                await until(win, async () => Number(await countItems()) < Number(all), 10);
                const vulnerable = await countItems();
                ctx.record('vulnerable-narrows-the-list', Number(vulnerable) < Number(all) && Number(vulnerable) >= 1, `${all} -> ${vulnerable}`);
                const firstItem = async () => (await manager.locator('body').innerText()).split(/Top-level packages \(\d+\)\s*/)[1]?.split('\n')[0] ?? '';
                ctx.record('only-newtonsoft-json-is-left', Number(vulnerable) === 1 && /^Newtonsoft\.Json/.test(await firstItem()), await firstItem());
                await manager.getByText('Vulnerable', { exact: true }).click();
                await until(win, async () => await countItems() === all, 10);
                await manager.getByText('Deprecated', { exact: true }).click();
                const deprecatedRows = () => manager.locator('[role=option]').allInnerTexts();
                ctx.record('deprecated-narrows-the-list',
                    await until(win, async () => Number(await countItems()) < Number(all) && (await deprecatedRows()).some(row => row.startsWith('WindowsAzure.Storage')), 10),
                    `${await countItems()} ${JSON.stringify((await deprecatedRows()).map(row => row.split('\n')[0]))}`);
                await manager.getByText('Deprecated', { exact: true }).click();
                await until(win, async () => await countItems() === all, 10);

                // Updates and Refresh
                await manager.getByRole('tab', { name: 'Updates' }).click();
                ctx.record('updates-shows-the-labels-too', await waitText(ctx, manager, /Newtonsoft\.Json[\s\S]{0,400}?vulnerable: high/i, 60));
                await manager.getByRole('tab', { name: 'Installed' }).click();
                await manager.locator('span[title="Refresh"] button').click();
                // (the lists reload: the labels go and come back. They did not visibly go in 2026-12-29's run, so this ran its whole
                // 5 s; 2 s is enough to see a reload start)
                await ctx.waitFor(async () => !/Newtonsoft\.Json[\s\S]{0,400}?vulnerable: high/i.test(await bodyText(manager)), 2, 200);
                ctx.record('after-refresh-the-labels-come-back', await waitText(ctx, manager, /Newtonsoft\.Json[\s\S]{0,400}?vulnerable: high/i, 60));
            },
            expect: recorded(['the-solution-explorer-has-rows', 'the-solution-explorer-allows-no-unsafe-eval', 'the-manager-opens', 'the-manager-allows-no-unsafe-eval',
                'serilog-shows-its-authors', 'no-by-unknown', 'newtonsoft-json-is-labelled-vulnerable-high', 'windowsazure-storage-is-labelled-deprecated',
                'the-details-of-newtonsoft-json-list-the-advisory-links', 'the-details-of-windowsazure-storage-name-the-replacement', 'vulnerable-narrows-the-list',
                'only-newtonsoft-json-is-left', 'deprecated-narrows-the-list', 'updates-shows-the-labels-too', 'after-refresh-the-labels-come-back']),
        },
        {
            id: '4.30', title: 'The transitive System.Net.Http and System.Text.RegularExpressions of the net472 Shop.Legacy are labelled vulnerable', budget: 240,
            tour: { do: 'On **Installed**, open **Transitive packages**.', expect: 'System.Net.Http and System.Text.RegularExpressions 4.3.0 are listed with "vulnerable: high".', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win } = ctx;
                const { packageRow, until } = await cpmLib();
                const manager = await solutionManager(ctx);
                if (!manager) throw new Error('the NuGet manager did not open');
                await installed(ctx, manager);
                const transitive = manager.getByText(/Transitive packages \(\d+\)/).first();
                await transitive.waitFor({ timeout: 30000 });
                if (await transitive.getAttribute('aria-expanded') === 'false') await transitive.click();
                for (const id of ['System.Net.Http', 'System.Text.RegularExpressions']) {
                    const row = packageRow(manager, id);
                    const labelled = await until(win, async () => /vulnerable: high/.test(await row.innerText({ timeout: 1000 })), 60);
                    ctx.record('transitive-labelled-vulnerable-high', labelled, `${id}: ${await row.innerText().catch(e => e.message)}`);
                }
                await transitive.click();
            },
            expect: recorded(['transitive-labelled-vulnerable-high']),
        },
        {
            id: '4.31', title: 'A long unbreakable description (Microsoft.AspNetCore.TestHost) keeps its row within the list, cut at two lines; also in a narrow window', budget: 480,
            tour: {
                do: 'On **Installed** and **Updates**, look at **Microsoft.AspNetCore.TestHost**; make the window 760 px wide and look again.',
                expect: 'Its row is not wider than the list (but for the id), the description at most two lines; in the narrow window the id and the description wrap within the row.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const { openTab, packageRow, until } = await cpmLib();
                const manager = await solutionManager(ctx);
                if (!manager) throw new Error('the NuGet manager did not open');
                ctx.state.size = await windowSize(ctx);
                try {
                    const measure = async () => {
                        const row = packageRow(manager, 'Microsoft.AspNetCore.TestHost');
                        await row.waitFor({ timeout: 60000 });
                        await until(win, async () => /github\.com\/dotnet\/\w+\/tree\//.test(await row.innerText({ timeout: 1000 })), 30);
                        const list = await listScroll(row);
                        return row.evaluate((e, listWidth) => {
                            const description = [...e.querySelectorAll('div')].find(d => getComputedStyle(d).webkitLineClamp === '2');
                            const style = description && getComputedStyle(description);
                            const box = description?.getBoundingClientRect();
                            let list = e.parentElement;
                            while (list && !/(auto|scroll)/.test(getComputedStyle(list).overflowY)) list = list.parentElement;
                            // the package id (one word, not wrapped) and the column it is in: how far the id alone goes past its column
                            const id = [...e.querySelectorAll('span')].find(s => s.textContent === 'Microsoft.AspNetCore.TestHost');
                            const idOverflow = id ? Math.max(0, id.getBoundingClientRect().right - id.parentElement.getBoundingClientRect().right) : 0;
                            return {
                                row: e.scrollWidth, rowBox: e.getBoundingClientRect().width, list: listWidth, listRight: list.getBoundingClientRect().right, idOverflow,
                                description: description?.textContent.slice(0, 160), right: box?.right, overflow: description && description.scrollWidth - description.clientWidth,
                                height: box?.height, line: style && parseFloat(style.lineHeight), column: description?.clientWidth,
                            };
                        }, list.width);
                    };
                    // the text the description wraps in: "...built from the source code at https://github.com/dotnet/<repo>/tree/<hash>"
                    const longText = m => !!m.description && /github\.com\/dotnet\/\w+\/tree\//.test(m.description);
                    const descriptionFits = m => longText(m) && m.overflow <= 0 && m.right <= m.listRight + 1 && m.height <= m.line * 2 + 1;
                    // the row's content may go past the list only by what the package id goes past its column (a one-word id is not wrapped, as in
                    // Visual Studio; with the Updates tab's checkbox and Windows' wider font it does not fit a list of 252 px: run 50408482202)
                    const fits = m => descriptionFits(m) && m.rowBox <= m.list + 1 && m.row <= m.list + 1 + m.idOverflow;
                    // a tab whose list lacks the package (its update check got no answer from nuget.org in time): Refresh, up to twice
                    const withTestHost = async tab => {
                        await openTab(win, manager, tab);
                        for (let attempt = 0; attempt < 2; attempt++) {
                            if (await ctx.waitFor(async () => await packageRow(manager, 'Microsoft.AspNetCore.TestHost').count() > 0, 45)) return;
                            ctx.note(`${tab} lists no Microsoft.AspNetCore.TestHost: Refresh (${attempt + 1})`);
                            await manager.locator('span[title="Refresh"] button').click();
                        }
                    };
                    for (const tab of ['Installed', 'Updates']) {
                        await withTestHost(tab);
                        const m = await measure();
                        ctx.record('row-not-wider-than-the-list', fits(m), `${tab}: ${JSON.stringify(m)}`);
                        if (m.idOverflow > 0) ctx.note(`${tab} at ${m.list} px: the package id goes ${Math.round(m.idOverflow)} px past its column`);
                    }
                    // a narrow editor: the version moves below the text, so the id and the description wrap within the row (run 50849233668)
                    // the side bar as wide as on CI (~300 px; locally it came up 540 px wide and left the list 56 px of the 760)
                    ctx.state.sidebar = (await win.locator('.part.sidebar').boundingBox())?.width;
                    await ctx.pose({ sidebarWidth: 300 });
                    await setWindowSize(ctx, 760, 900);
                    const narrowFits = m => descriptionFits(m) && m.idOverflow <= 1 && m.rowBox <= m.list + 1 && m.row <= m.list + 1;
                    for (const tab of ['Installed', 'Updates']) {
                        await openTab(win, manager, tab);
                        let m;
                        // the layout follows the new window size a moment later
                        await until(win, async () => narrowFits(m = await measure()), 10);
                        ctx.record('narrow-window-wraps-within-the-row', narrowFits(m), `${tab} (list ${m.list} px): ${JSON.stringify(m)}`);
                    }
                } finally {
                    await setWindowSize(ctx, ...ctx.state.size);
                    if (ctx.state.sidebar) await ctx.pose({ sidebarWidth: Math.round(ctx.state.sidebar) }).catch(() => {});
                }
            },
            expect: recorded(['row-not-wider-than-the-list', 'narrow-window-wraps-within-the-row']),
        },
        {
            id: '4.32', title: 'In a short window the package list scrolls with the mouse wheel on Browse, Installed, Updates and Consolidate; the page stays', budget: 480,
            tour: { do: 'Make the window 520 px high; search **json** on **Browse**; on each tab turn the mouse wheel over the list.', expect: 'The list scrolls, the page does not.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win } = ctx;
                const { openTab, search, until } = await cpmLib();
                const manager = await solutionManager(ctx);
                if (!manager) throw new Error('the NuGet manager did not open');
                const size = await windowSize(ctx);
                try {
                    await setWindowSize(ctx, 1200, 520);
                    await ctx.waitFor(async () => (await windowSize(ctx))[1] === 520, 5, 200);
                    // nuget.org not answering within 30 s now and then ("Search failed", Browse (0)): searched again, up to three times
                    // (a manager that was open already may still be reading its lists again: the tab it shows can change under the click on
                    // Browse, and the search box was gone; 4.32 on Linux 2026-12-25 found Updates. Until it has settled, and each try again)
                    await ctx.waitFor(async () => { const body = await bodyText(manager); return !/Showing the last result|Initializing/.test(body) && /Browse/.test(body); }, 90, 1000);
                    for (let attempt = 0; attempt < 3; attempt++) {
                        const searched = await search(win, manager, 'json').then(() => true, error => { ctx.note(`the search for json (${attempt + 1}): ${error.message.split('\n')[0]}`); return false; });
                        if (searched && await ctx.waitFor(async () => await manager.locator('[role=option]').count() > 0, 45)) break;
                        ctx.note(`Browse found nothing for json (${attempt + 1}): ${(await bodyText(manager)).slice(0, 200)}`);
                    }
                    for (const tab of ['Browse', 'Installed', 'Updates', 'Consolidate']) {
                        if (tab !== 'Browse') await openTab(win, manager, tab);
                        const row = manager.locator('[role=option]').first();
                        await row.waitFor({ timeout: 60000 });
                        await resetScroll(row);
                        const before = await listScroll(row);
                        ctx.record('the-list-is-longer-than-its-box', before.scrollHeight > before.height, `${tab} (${await manager.locator('[role=option]').count()} packages): ${JSON.stringify(before)}`);
                        const box = await row.boundingBox();
                        await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                        await win.mouse.wheel(0, 300);
                        let after;
                        await until(win, async () => (after = await listScroll(row)).top > 0, 5);
                        ctx.record('the-mouse-wheel-scrolls-the-list-the-page-stays', after.top > 0 && after.page === 0 && before.page === 0, `${tab}: ${JSON.stringify({ before, after })}`);
                    }
                } finally {
                    await setWindowSize(ctx, ...size);
                }
            },
            expect: recorded(['the-list-is-longer-than-its-box', 'the-mouse-wheel-scrolls-the-list-the-page-stays']),
        },
        {
            id: '4.33', title: 'Install and Uninstall on Browse follow the ticked projects (#150); no content security policy error while the tree and the manager are used', budget: 540,
            tour: {
                do: 'Search **Humanizer.Core** on **Browse**, tick **Shop.Core**, **Install**; tick **Shop.Worker** too.',
                expect: 'Before: Install on, Uninstall off; installed: Update off, Uninstall on; with Shop.Worker: both on. No content security policy message in the console or the webviews (one made on purpose is heard).',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const { button, packageRow, search, tickProject, until } = await cpmLib();
                // content security policy errors: the window's console (webviews report there too) and the webviews' own violation events
                const cspMessages = [];
                const onConsole = message => { if (/Content Security Policy|Refused to/i.test(message.text())) cspMessages.push(message.text()); };
                win.on('console', onConsole);
                const armed = new WeakSet();
                const armCsp = async () => {
                    for (const frame of win.frames()) {
                        if (!frame.url().includes('fake.html') || armed.has(frame)) continue;
                        if (await frame.evaluate(() => { window.__csp ??= []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); return true; }).catch(() => false)) armed.add(frame);
                    }
                };
                const onNavigated = () => { void armCsp(); };
                win.on('framenavigated', onNavigated);
                const cspViolations = async () => (await Promise.all(win.frames().filter(f => f.url().includes('fake.html')).map(f => f.evaluate(() => window.__csp ?? []).catch(() => [])))).flat();
                try {
                    const tree = await ctx.tree();
                    await armCsp();
                    const manager = await solutionManager(ctx);
                    if (!manager) throw new Error('the NuGet manager did not open');
                    await armCsp();
                    // use both: the tree (a project's Dependencies), the manager (search, install a package)
                    await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Dependencies']);
                    // (searched again when nuget.org did not answer within 30 s, up to three times)
                    for (let attempt = 0; attempt < 3; attempt++) {
                        await search(win, manager, 'Humanizer.Core');
                        if (await ctx.waitFor(async () => await packageRow(manager, 'Humanizer.Core').count() > 0, 45)) break;
                        ctx.note(`Browse found no Humanizer.Core (${attempt + 1}): ${(await bodyText(manager)).slice(0, 200)}`);
                    }
                    await packageRow(manager, 'Humanizer.Core').click();
                    await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });
                    await tickProject(manager, 'Shop.Core');
                    // #150, as in Visual Studio: Uninstall is disabled while no selected project has the package
                    const enabled = name => button(manager, name).isEnabled().catch(() => undefined);
                    ctx.record('browse-install-enabled-uninstall-disabled',
                        await until(win, async () => await enabled('Install') === true && await enabled('Uninstall') === false, 15),
                        `Install ${await enabled('Install')}, Uninstall ${await enabled('Uninstall')}`);
                    await button(manager, 'Install').click();
                    ctx.record('the-install-went-through', await ctx.waitFor(() => read(ctx, SHOP_CORE).includes('Humanizer.Core'), 120), read(ctx, SHOP_CORE));
                    ctx.record('installed-update-disabled-uninstall-enabled',
                        await until(win, async () => await enabled('Update') === false && await enabled('Uninstall') === true, 60),
                        `Update ${await enabled('Update')}, Uninstall ${await enabled('Uninstall')}`);
                    // with Shop.Worker (without it) ticked too: Install for Shop.Worker, Uninstall for Shop.Core
                    await tickProject(manager, 'Shop.Worker');
                    ctx.record('install-and-uninstall-enabled',
                        await until(win, async () => await enabled('Install') === true && await enabled('Uninstall') === true, 15),
                        `Install ${await enabled('Install')}, Uninstall ${await enabled('Uninstall')}`);
                    await tickProject(manager, 'Shop.Worker', false);
                    // no violation may come within 3 s of the install (there is no state to wait for): watched for that long
                    await ctx.waitFor(async () => cspMessages.length > 0 || (await cspViolations()).length > 0, 3, 300);
                    const seen = [...cspMessages];
                    const violations = await cspViolations();
                    ctx.record('no-content-security-policy-message-in-the-console', seen.length === 0, JSON.stringify(seen));
                    ctx.record('no-securitypolicyviolation-in-the-webviews', violations.length === 0, JSON.stringify(violations));
                    // the listeners hear a violation: an inline script without the page's nonce is refused (Playwright's own evaluate is not
                    // subject to the policy, a script element it adds is)
                    await manager.evaluate(() => { const script = document.createElement('script'); script.textContent = 'window.__ran = 1'; document.body.appendChild(script); });
                    await until(win, async () => (await cspViolations()).length > 0, 10);
                    const heard = (await cspViolations()).length > 0;
                    const logged = cspMessages.length > seen.length;
                    ctx.record('a-violation-made-on-purpose-is-heard', heard, `event ${heard}, console ${logged}`);
                    if (!logged) ctx.note('the window\'s console did not get the webview\'s violation; the webviews\' own events are what counts');
                } finally {
                    win.off('console', onConsole);
                    win.off('framenavigated', onNavigated);
                }
            },
            expect: recorded(['browse-install-enabled-uninstall-disabled', 'the-install-went-through', 'installed-update-disabled-uninstall-enabled', 'install-and-uninstall-enabled',
                'no-content-security-policy-message-in-the-console', 'no-securitypolicyviolation-in-the-webviews', 'a-violation-made-on-purpose-is-heard']),
        },
        {
            id: '4.34', title: 'Clean-up: Shop.Core, Shop.Worker and Contoso.slnx as in the sample, no Shop.Legacy; restored', budget: 420, cleanup: '4.28',
            tour: { do: '(the sample as it was: the packages and Shop.Legacy taken out, `dotnet restore`)', expect: 'The solution restores.' },
            run: async ctx => {
                await fresh(ctx);
                for (const path of [SHOP_CORE, WORKER, SLNX]) if (read(ctx, path) !== sampleText(ctx, path)) await writeWhenFree(ctx, path, sampleText(ctx, path));
                await removeWhenFree(ctx, ctx.at('src/Shop.Legacy'));
                ctx.state.restore = await runIn(ctx, 'dotnet', ['restore', SLNX, '-v', 'q', '-nologo'], { seconds: 600 });
            },
            expect: [{
                id: '4.34/sample-again',
                check: async ctx => ({
                    ok: [SHOP_CORE, WORKER, SLNX].every(path => read(ctx, path) === sampleText(ctx, path)) && !existsSync(ctx.at('src/Shop.Legacy')) && ctx.state.restore?.code === 0,
                    detail: `restore exit ${ctx.state.restore?.code}: ${ctx.state.restore?.out?.slice(-600)}`,
                }),
            }],
        },
    ],
};
