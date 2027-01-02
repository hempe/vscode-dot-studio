// Chapter 4, part c (P4 of the chain migration): the NuGet checks that run on Contoso, moved in nearly as they were (ctx.record keeps
// each old check(...) as an assertion of its step): check-include-prerelease.mjs (4.23), check-nuget-update-from-tree.mjs (4.24),
// check-transitive-packages.mjs (4.25, 4.26: the parts chapter 4's steps 4.2 and 4.3 do not cover), the rest of
// check-nuget-in-project-files.mjs' first part (4.27: no Problems entry, completion of package ids).
// Each step that changes the workspace is a detour: the runner resets it to the mark before the step afterwards, so the next step (and
// the chapters after this one) see the plain sample. They start where 4.22 left: Contoso built, as the sample, packages from nuget.org.
import { existsSync, readFileSync } from 'node:fs';
import { fresh, quickOpen, recorded, runIn } from '../steps-lib.mjs';
import { writeWhenFree } from '../helpers/p4.mjs';

const SETTINGS = '.vscode/settings.json';
const SHOP_CORE = 'src/Shop.Core/Shop.Core.csproj';
const SHOP_WEB = 'src/Shop.Web/Shop.Web.csproj';
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
/** cpm-lib.mjs (the NuGet manager's controls), loaded inside a step: a chapter imports no lib.mjs at the top */
const cpmLib = () => import('../../cpm-lib.mjs');
/** The workspace settings with these added (written again while Windows has the file busy) */
async function withSettings(ctx, added) {
    let settings = {};
    try { settings = JSON.parse(read(ctx, SETTINGS) || '{}'); } catch { /* not JSON: replaced */ }
    await writeWhenFree(ctx, SETTINGS, `${JSON.stringify({ ...settings, ...added }, null, 2)}\n`);
}
/** Every editor closed (the NuGet manager's tabs too: findFrame takes the first frame that matches) */
async function closeAll(ctx) {
    await fresh(ctx);
}

export default {
    id: 4, title: 'NuGet', from: 'checkpoint-2',
    steps: [
        {
            id: '4.23', title: 'shinobi.nuget.includePrerelease on: the solution\'s manager opens with Include prerelease ticked; off: unticked', budget: 240, detour: true,
            tour: {
                do: 'Set **shinobi.nuget.includePrerelease** to true, run **.NET: Open NuGet Package Manager for Solution**; close it, set the setting to false, open it again.',
                expect: 'Include prerelease is ticked with the setting on and not ticked with it off.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                for (const on of [true, false]) {
                    await closeAll(ctx);
                    await withSettings(ctx, { 'shinobi.nuget.includePrerelease': on });
                    // the setting is read when the manager opens: until VS Code has the file's new value
                    await ctx.waitFor(async () => JSON.parse(read(ctx, SETTINGS)).hasOwnProperty('shinobi.nuget.includePrerelease'), 10);
                    const findBox = async () => {
                        for (const f of win.frames()) {
                            const c = f.getByText('Include prerelease').first().locator('xpath=..').locator('input[type=checkbox]').first();
                            if (await c.count().catch(() => 0) > 0) return c;
                        }
                        return undefined;
                    };
                    // The manager reads the setting when it opens, and VS Code takes a moment to read the changed settings file: opened
                    // right away (runCommand no longer pads 900 ms) it showed the value before, 2026-12-29. Fixed by #225 (an open manager
                    // follows the setting's change), so the retries below should no longer happen: they stay as a guard, and a note
                    // "again (2)" in the log means #225 is back. A manager that shows the old value is closed and opened again; up to three times
                    let box;
                    let checked;
                    let ok = false;
                    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
                        if (attempt > 1) { ctx.note(`the manager opened with Include prerelease ${checked} for the setting ${on}: again (${attempt})`); await closeAll(ctx); }
                        await L.runCommand(win, '.NET: Open NuGet Package Manager for Solution');
                        await ctx.waitFor(async () => !!(box = await findBox()), 30);
                        if (!box) break;
                        ok = await ctx.waitFor(async () => (checked = await box.isChecked({ timeout: 1000 })) === on, 5);
                    }
                    ctx.record('the-nuget-manager-shows-include-prerelease', !!box);
                    if (!box) continue;
                    ctx.record('include-prerelease-is-checked', ok, `setting ${on}: ${checked}`);
                }
                await closeAll(ctx);
            },
            expect: recorded(['the-nuget-manager-shows-include-prerelease', 'include-prerelease-is-checked']),
        },
        {
            id: '4.24', title: 'An old Serilog under Shop.Core\'s Packages: the row notes the newer version; Update... opens Shop.Core\'s manager on Updates at Serilog, again with it open', budget: 420, detour: true,
            tour: {
                do: '`dotnet add src/Shop.Core package Serilog --version 4.2.0`; expand **Shop.Core** > **Dependencies** > **Packages**; right-click **Serilog (4.2.0)** > **Update...**; click **Browse** in the manager, then **Update...** again.',
                expect: 'The row says "x.y.z available" (muted); the manager of Shop.Core opens on Updates with Serilog selected; the second Update... goes back there in the same tab.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await closeAll(ctx);
                const added = await runIn(ctx, 'dotnet', ['add', SHOP_CORE, 'package', 'Serilog', '--version', '4.2.0'], { seconds: 300 });
                if (added.code !== 0) throw new Error(`dotnet add package failed: ${added.out.slice(-600)}`);
                const tree = await ctx.tree();
                await L.settle(win, tree);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Packages']);
                await L.settle(win, tree);

                const selectedTab = async frame => (await frame.locator('[role="tab"][aria-selected="true"]').first().innerText().catch(() => '')).trim();
                const selectedRow = async frame => (await frame.locator('[role="option"][aria-selected="true"]').first().innerText().catch(() => '')).trim();
                const landed = frame => ctx.waitFor(async () => /^Updates/.test(await selectedTab(frame)) && /^Serilog/.test(await selectedRow(frame)), 90, 1000);

                // newer version note: asked in the background when Packages opens (nuget.org), then the tree shows it
                let note = '';
                await ctx.waitFor(async () => !!(note = (await L.rowByName(tree, 'Serilog (4.2.0)').locator('.node-note').innerText({ timeout: 1000 }).catch(() => '')).trim()), 90, 1000);
                ctx.record('serilog-notes-a-newer-version', /^\d+\.\d+\.\d+ available$/.test(note), note);

                // Update... on Serilog
                await L.contextMenu(win, tree, 'Serilog (4.2.0)', ['Update...']);
                const manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 60);
                ctx.record('the-nuget-manager-opens', !!manager);
                const ok = manager && await landed(manager);
                ctx.record('on-the-updates-tab-with-serilog-selected', !!ok, manager ? `${await selectedTab(manager)} / ${await selectedRow(manager)}` : '');
                const tabs = (await L.editorTabs(win)).filter(tab => /NuGet/.test(tab));
                ctx.record('as-the-manager-of-shop-core', tabs.some(tab => /Shop\.Core/.test(tab)), JSON.stringify(tabs));

                // again, with the manager open
                await manager?.getByRole('tab', { name: 'Browse' }).click().catch(() => undefined);
                await L.contextMenu(win, tree, 'Serilog (4.2.0)', ['Update...']);
                ctx.record('the-open-manager-goes-back-to-serilog-on-updates', !!manager && await landed(manager));
                ctx.record('no-second-manager-tab', (await L.editorTabs(win)).filter(tab => /NuGet/.test(tab)).length === 1, JSON.stringify(await L.editorTabs(win)));
                await closeAll(ctx);
            },
            expect: recorded(['serilog-notes-a-newer-version', 'the-nuget-manager-opens', 'on-the-updates-tab-with-serilog-selected', 'as-the-manager-of-shop-core',
                'the-open-manager-goes-back-to-serilog-on-updates', 'no-second-manager-tab']),
        },
        {
            id: '4.25', title: 'The solution\'s manager: "Transitive packages (N)" collapsed; opened, a transitive package says so and offers no uninstall', budget: 240,
            tour: {
                do: 'Run **.NET: Open NuGet Package Manager for Solution**; click **Transitive packages (N)**, then its first package.',
                expect: 'The section is collapsed at first and opens; the package\'s row says "Transitive, in N projects", its details "Only referenced through other packages", no Uninstall.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await closeAll(ctx);
                // (runCommand waits for the palette: typed before it opened, the command never ran)
                await L.runCommand(win, '.NET: Open NuGet Package Manager for Solution');
                let manager, header;
                await ctx.waitFor(async () => {
                    for (const f of win.frames()) {
                        const h = f.getByText(/Transitive packages \(\d+\)/).first();
                        if (await h.count().catch(() => 0)) { manager = f; header = h; return true; }
                    }
                    return false;
                }, 90);
                ctx.record('the-manager-lists-transitive-packages-n', !!header);
                if (!header) return;
                ctx.record('collapsed-at-first', await header.getAttribute('aria-expanded') === 'false');
                await header.click();
                ctx.record('a-click-expands-it', await ctx.waitFor(async () => await header.getAttribute('aria-expanded', { timeout: 1000 }) === 'true', 10));
                // the packages are the divs after the header
                const items = header.locator('xpath=following-sibling::div');
                const count = await items.count();
                ctx.record('it-lists-packages', count > 0, String(count));
                if (count === 0) return;
                await items.first().click();
                ctx.record('the-details-say-it-is-only-referenced-through-other-packages', await ctx.waitFor(async () => await manager.getByText(/Only referenced through other packages/).count() > 0, 15));
                ctx.record('the-list-item-says-it-is-transitive', await manager.getByText(/Transitive, in \d+ project/).count() > 0);
                ctx.record('and-offer-no-uninstall', await manager.getByRole('button', { name: /uninstall|remove/i }).count() === 0 && await manager.getByText(/Remove package from selected projects/).count() === 0);
                await closeAll(ctx);
            },
            expect: recorded(['the-manager-lists-transitive-packages-n', 'collapsed-at-first', 'a-click-expands-it', 'it-lists-packages',
                'the-details-say-it-is-only-referenced-through-other-packages', 'the-list-item-says-it-is-transitive', 'and-offer-no-uninstall']),
        },
        {
            id: '4.26', title: 'Shop.Web\'s manager: a transitive package\'s version says "(transitive)", its hover what brings it in; Install makes it a top-level package', budget: 420, detour: true,
            tour: {
                do: 'Right-click **Shop.Web** > **Manage NuGet Packages...**; **Installed**, open **Transitive packages**, click **Microsoft.Data.Sqlite.Core**; point at Shop.Web\'s version; **Install**.',
                expect: 'Shop.Web\'s version reads "x.y.z (transitive)"; the hover shows Shop.Web, Microsoft.EntityFrameworkCore.Sqlite and down to the package; Install writes a PackageReference into Shop.Web.csproj and the package moves to the top-level packages.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { packageRow, text } = await cpmLib();
                await closeAll(ctx);
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.contextMenu(win, tree, 'Shop.Web', ['Manage NuGet Packages...']);
                const manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 60);
                if (!manager) throw new Error('Shop.Web\'s manager did not open');
                await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
                const header = manager.getByText(/Transitive packages \(\d+\)/).first();
                await header.waitFor({ timeout: 90000 });
                // A manager that opens again shows the lists of the last time first (#40), marked as such: 4.62 installed Humanizer.Core
                // there and 4.63 took it out again, so those lists have one top-level package more than Shop.Web.csproj. The count before
                // is the project file's; the list is read once the last time's lists are gone
                await ctx.waitFor(async () => !/Showing the last result while the lists are read again/.test(await text(manager)), 90);
                const before = (read(ctx, SHOP_WEB).match(/<PackageReference\s/g) ?? []).length;
                if (await header.getAttribute('aria-expanded') === 'false') await header.click();
                const id = 'Microsoft.Data.Sqlite.Core';
                await packageRow(manager, id).waitFor({ timeout: 15000 });
                await packageRow(manager, id).click();
                await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });

                // the project's version: what it gets, marked transitive; the hover names what brings it in
                const version = manager.getByText(/^\d+\.\d+\.\d+\S* \(transitive\)$/).first();
                ctx.record('the-project-list-shows-the-version-shop-web-gets-transitive', await ctx.waitFor(async () => await version.count() > 0, 15), (await text(manager)).slice(-600));
                await version.hover();
                const tooltip = manager.locator('[role=tooltip]');
                await ctx.waitFor(async () => !/Loading/.test(await tooltip.first().innerText({ timeout: 1000 }).catch(() => 'Loading')), 15);
                const box = await tooltip.first().innerText().catch(() => '');
                ctx.record('hovering-it-shows-what-brings-it-in', /Shop\.Web/.test(box) && /Microsoft\.EntityFrameworkCore\.Sqlite \d/.test(box) && new RegExp(`${id.replace(/\./g, '\\.')} \\d`).test(box), box);
                await win.mouse.move(5, 5);

                // Install makes it a direct reference
                await manager.getByRole('button', { name: 'Install', exact: true }).click();
                const referenced = await ctx.waitFor(() => read(ctx, SHOP_WEB).includes(`Include="${id}"`), 120);
                ctx.record('install-adds-a-packagereference-to-shop-web-csproj', referenced, read(ctx, SHOP_WEB));
                const moved = await ctx.waitFor(async () => {
                    const body = await text(manager);
                    const top = body.split(/Transitive packages \(\d+\)/)[0];
                    return Number(body.match(/Top-level packages \((\d+)\)/)?.[1]) === Number(before) + 1 && top.includes(id);
                }, 120);
                ctx.record('and-the-package-moves-to-the-top-level-packages', moved, `${before} before: ${(await text(manager)).slice(0, 800)}`);
                await closeAll(ctx);
            },
            expect: recorded(['the-project-list-shows-the-version-shop-web-gets-transitive', 'hovering-it-shows-what-brings-it-in',
                'install-adds-a-packagereference-to-shop-web-csproj', 'and-the-package-moves-to-the-top-level-packages']),
        },
        {
            id: '4.27', title: 'An old Serilog in Shop.Core.csproj: no Problems entry for it; inside Include="" package ids from nuget.org are completed', budget: 240, detour: true,
            tour: {
                do: 'Add `<PackageReference Include="Serilog" Version="4.1.0" />` to **Shop.Core.csproj**, open it; open **Problems**; replace `Serilog` by `Newtonsoft.Js` and press **Ctrl+Space**.',
                expect: 'Problems has no entry for Serilog; the completion lists Newtonsoft.Json.',
                doc: 'docs/nuget.md#in-project-files',
            },
            run: async ctx => {
                const { win } = ctx;
                await closeAll(ctx);
                const text = read(ctx, SHOP_CORE);
                await writeWhenFree(ctx, SHOP_CORE, text.replace('<ItemGroup>\r\n', '<ItemGroup>\n').replace('<ItemGroup>\n', '<ItemGroup>\n    <PackageReference Include="Serilog" Version="4.1.0" />\n'));
                await quickOpen(ctx, SHOP_CORE);
                const wavy = () => win.locator('.editor-group-container.active .view-lines span').evaluateAll(spans => spans
                    .filter(span => !span.querySelector('span') && getComputedStyle(span).textDecorationStyle === 'wavy' && getComputedStyle(span).textDecorationLine.includes('underline'))
                    .map(span => span.textContent));
                if (!await ctx.waitFor(async () => (await wavy()).includes('4.1.0'), 120)) throw new Error('Serilog\'s version was not underlined');
                await win.keyboard.press('Control+Shift+m');
                await win.locator('.markers-panel').first().waitFor({ timeout: 10000 }).catch(() => undefined);
                // no entry may show (the panel is open; the underline is there, so the extension has looked): read it for a moment
                let problems = '';
                await ctx.waitFor(async () => { problems = (await win.locator('.markers-panel .monaco-list-row').allTextContents()).join(' | '); return /Serilog|4\.1\.0/.test(problems); }, 3, 300);
                ctx.record('no-problems-entry-for-it', !/Serilog|4\.1\.0/.test(problems), problems);
                await win.keyboard.press('Control+Shift+m');

                // completion of ids: the id replaced with a new start, Include="Newtonsoft.Js
                await win.locator('.editor-group-container.active .view-lines').first().click();
                await win.keyboard.press('Control+f');
                await win.keyboard.type('Serilog"');
                await win.keyboard.press('Enter');
                await win.keyboard.press('Escape');
                await win.keyboard.press('ArrowLeft');
                for (let i = 0; i < 7; i++) await win.keyboard.press('Shift+ArrowRight');
                await win.keyboard.type('Newtonsoft.Js');
                await win.keyboard.press('Control+Space');
                let labels = [];
                await ctx.waitFor(async () => {
                    labels = await win.locator('.suggest-widget .monaco-list-row').evaluateAll(list => list.map(row => row.querySelector('.label-name')?.textContent?.trim() ?? ''));
                    return labels.includes('Newtonsoft.Json');
                }, 30);
                ctx.record('inside-include-package-ids-from-nuget-org-are-listed', labels.includes('Newtonsoft.Json'), JSON.stringify(labels.slice(0, 8)));
                await win.keyboard.press('Escape');
                await closeAll(ctx);
            },
            expect: recorded(['no-problems-entry-for-it', 'inside-include-package-ids-from-nuget-org-are-listed']),
        },
    ],
};
