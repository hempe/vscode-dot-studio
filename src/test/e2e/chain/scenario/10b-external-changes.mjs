// Chapter 10, part b: changes made outside VS Code (#140; check-external-changes.mjs and check-watch-build-folder.mjs, moved in nearly as
// they were: their assertions recorded with ctx.record). From the chain's own Node process, on Contoso with Shop.Core > Orders and Pricing >
// Discounts open and Order.cs in an editor: a burst of files created, deleted and rewritten, a folder renamed, Order.cs edited, a file of the
// collapsed Shop.Api deleted; the tree shows exactly the files on disk and the editor the new text. Then the Error List after builds with
// files written, fixed and deleted from outside. Then (#75) a Directory.Build.props edited from outside above a project under build/,
// packages/ and other/: the linked file shows without a reload. Every step is a detour: the workspace goes back to the sample afterwards.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, debugOutput, editorText, fresh, json, recorded, tfm } from '../steps-lib.mjs';

const BURST = Number(process.env.BURST ?? 40);
const classText = (name, body = '') => `namespace Shop.Core.Orders;\n\npublic class ${name}\n{\n${body}}\n`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The tree's rows in order: name and indentation (lib-external-changes.mjs) */
const treeRows = frame => frame.locator('.tree-node').evaluateAll(list => list.map(e => ({
    name: (e.querySelector('.node-name')?.textContent ?? e.textContent).trim(),
    depth: parseFloat(getComputedStyle(e).paddingLeft) || 0,
})), undefined, { timeout: 5000 }).catch(() => []);
/** The names of the rows right below the row reached by `names` (each searched below the one before), sorted; null when not shown */
async function childrenOf(frame, names) {
    const all = await treeRows(frame);
    let index = -1, depth = -1;
    for (const name of names) {
        let found = -1;
        for (let i = index + 1; i < all.length; i++) {
            if (index >= 0 && all[i].depth <= depth) break;
            if (all[i].name === name) { found = i; break; }
        }
        if (found < 0) return null;
        index = found;
        depth = all[found].depth;
    }
    const below = [];
    for (let i = index + 1; i < all.length && all[i].depth > depth; i++) below.push(all[i]);
    const childDepth = Math.min(...below.map(row => row.depth));
    return below.filter(row => row.depth === childDepth).map(row => row.name).sort();
}
/** What the tree should show of a project folder: its files and folders on disk (no bin, obj); [] while it is not there */
const onDisk = folder => { try { return readdirSync(folder).filter(name => !/^(bin|obj)$/.test(name)).sort(); } catch { return []; } };
const diff = (shown, disk) => {
    if (!shown) return 'not shown';
    const missing = disk.filter(name => !shown.includes(name));
    const extra = shown.filter(name => !disk.includes(name));
    const list = names => json(names.length > 12 ? [...names.slice(0, 12), `... ${names.length - 12} more`] : names);
    return `${shown.length} shown, ${disk.length} on disk; missing ${list(missing)}, extra ${list(extra)}`;
};
/** lib-external-changes.mjs treeMatchesDisk: the rows right below the row at `names` are the entries of `folder` on disk, within `seconds` */
async function treeMatchesDisk(ctx, slug, label, names, folder, seconds = 60) {
    const tree = await ctx.tree();
    let shown;
    const ok = await ctx.waitFor(async () => json(shown = await childrenOf(tree, names)) === json(onDisk(folder)), seconds, 500);
    ctx.record(slug, ok, `${label}: ${diff(shown, onDisk(folder))}`);
    return ok;
}
/** Opens the file of a row of the tree in an editor of its own (a double-click keeps it, a click is a preview the next one replaces) */
async function openFile(ctx, name) {
    await ctx.L.rowByName(await ctx.tree(), name).dblclick();
    await ctx.win.locator(`.tab[aria-label*="${name}"]`).first().waitFor({ timeout: 15000 });
}
/** The Error List shown, once it has rows; a function that reads its rows as "CODE File" (sorted), e.g. "CS0029 Orders/Broken.cs" */
async function openErrorList(ctx, seconds = 120) {
    await ctx.L.runCommand(ctx.win, 'Show Error List');
    let el;
    await ctx.waitFor(async () => {
        for (const f of ctx.win.frames()) if (await f.locator('table tbody tr.row').count().catch(() => 0) > 0) { el = f; return true; }
        return false;
    }, seconds, 1000);
    if (!el) throw new Error('the Error List shows no rows after the build');
    return async () => (await el.locator('tbody tr.row').evaluateAll(list => list.map(row => {
        const cells = [...row.querySelectorAll('td')].map(td => td.textContent.trim());
        return `${cells[1]} ${cells.find(text => /\.(cs|razor|cshtml)$/.test(text)) ?? ''}`.trim();
    })).catch(() => [])).sort();
}
/** lib-external-changes.mjs startBuild: Ctrl+Shift+B, and again while the build before still runs (VS Code asks which instance to terminate) */
async function startBuild(ctx, seconds = 240) {
    const win = ctx.win;
    const asked = win.locator('.quick-input-widget input[placeholder="Select an instance to terminate"]');
    let started = false;
    await ctx.waitFor(async () => {
        await win.keyboard.press('Control+Shift+b');
        if (!await asked.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) { started = true; return true; }
        await win.keyboard.press('Escape');
        await asked.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        return false;
    }, seconds, 2000);
    return started;
}

const project = () => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`;
const PLACES = [['build', '_build', 'build/_build.csproj'], ['packages', 'Lib', 'packages/Lib/Lib.csproj'], ['other', 'Fresh', 'other/Fresh/Fresh.csproj']];

export default {
    id: 10, title: 'Incidents and clean-up', from: 'checkpoint-2',
    steps: [
        {
            id: '10.8', title: 'A burst of changes from outside (files created, deleted, rewritten, a folder renamed, Order.cs edited): the tree shows the disk', budget: 300, detour: true,
            tour: {
                do: 'Expand **Shop.Core** > **Orders** and **Pricing** > **Discounts**, open **Order.cs**; from outside: 40 files and a folder Batch of 20 created in Orders, 10 deleted, 10 rewritten, Discounts renamed to Rebates, Order.cs edited, Shop.Api\'s Catalog/Temp.cs deleted.',
                expect: 'Orders, Batch, Pricing, Rebates and Shop.Api > Catalog show exactly the files on disk; the editor shows the new text of Order.cs.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const win = ctx.win;
                const core = ctx.at('src/Shop.Core');
                const orders = join(core, 'Orders');
                const pricing = join(core, 'Pricing');
                const apiCatalog = ctx.at('src/Shop.Api/Catalog');
                // In Shop.Api, which stays collapsed: deleted from outside while no watcher of its folder exists (written before Shop.Api is
                // evaluated anew: the collapse below)
                writeFileSync(join(apiCatalog, 'Temp.cs'), 'namespace Shop.Api.Catalog;\n\npublic class Temp { }\n');
                const tree = await ctx.tree();
                // the tree drawn again for the new file before the rows are clicked (a click during the redraw was lost: r2, 10.8)
                await ctx.L.settle(ctx.win, tree, 2000);
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Pricing', 'Discounts']);
                await treeMatchesDisk(ctx, 'tree-matches-disk', 'before: Orders shows its files', ['Shop.Core', 'Orders'], orders);
                await openFile(ctx, 'Order.cs');
                // The project's first evaluation is in (the tree is drawn from MSBuild's list), so the burst changes a list, not the disk listing
                await ctx.L.settle(win, tree, 3000);

                const started = Date.now();
                for (let i = 1; i <= BURST; i++) {
                    writeFileSync(join(orders, `Gen${String(i).padStart(3, '0')}.cs`), classText(`Gen${i}`));
                    if (i % 10 === 0) await pause(50);
                }
                mkdirSync(join(orders, 'Batch'));
                for (let i = 1; i <= 20; i++) writeFileSync(join(orders, 'Batch', `B${i}.cs`), classText(`B${i}`));
                await pause(300);
                for (let i = 1; i <= Math.min(10, BURST); i++) rmSync(join(orders, `Gen${String(i).padStart(3, '0')}.cs`));
                for (let i = 11; i <= Math.min(20, BURST); i++) writeFileSync(join(orders, `Gen${String(i).padStart(3, '0')}.cs`), classText(`Gen${i}`, '    public int Changed { get; set; }\n'));
                renameSync(join(pricing, 'Discounts'), join(pricing, 'Rebates'));
                const order = join(orders, 'Order.cs');
                const marker = `// edited outside ${Date.now()}`;
                writeFileSync(order, `${marker}\n${readFileSync(order, 'utf8')}`);
                rmSync(join(apiCatalog, 'Temp.cs'));
                ctx.note(`burst: ${BURST + 20} files created, 10 deleted, 10 rewritten, a folder renamed, Order.cs edited, in ${Date.now() - started} ms`);

                await treeMatchesDisk(ctx, 'tree-matches-disk', 'after the burst: Orders shows exactly the files on disk', ['Shop.Core', 'Orders'], orders);
                await treeMatchesDisk(ctx, 'tree-matches-disk', 'Pricing shows Rebates and not Discounts', ['Shop.Core', 'Pricing'], pricing);
                // the editor's first lines in view (it may open where the file was last scrolled to): the marker is line 1
                await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click({ timeout: 5000 }).catch(() => {});
                await ctx.win.keyboard.press('Control+Home');
                ctx.record('editor-shows-outside-text', await ctx.waitFor(async () => (await editorText(ctx)).includes(marker), 30, 500), (await editorText(ctx)).slice(0, 120));
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders', 'Batch']);
                await treeMatchesDisk(ctx, 'tree-matches-disk', 'Orders/Batch (created outside) shows its 20 files', ['Shop.Core', 'Orders', 'Batch'], join(orders, 'Batch'));
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Pricing', 'Rebates']);
                await treeMatchesDisk(ctx, 'tree-matches-disk', 'Rebates (renamed outside) shows its files', ['Shop.Core', 'Pricing', 'Rebates'], join(pricing, 'Rebates'));
                // Shop.Api was collapsed: no watcher saw Temp.cs go
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Api', 'Catalog']);
                await treeMatchesDisk(ctx, 'tree-matches-disk', 'Shop.Api > Catalog (collapsed during the burst) does not show the deleted Temp.cs', ['Shop.Api', 'Catalog'], apiCatalog);
            },
            expect: recorded(['tree-matches-disk', 'editor-shows-outside-text']),
        },
        {
            id: '10.9', title: 'The Error List after builds with files written, fixed and deleted from outside', budget: 600, detour: true,
            tour: {
                do: 'From outside write Orders/Broken.cs and Orders/Doomed.cs with an error each; **Ctrl+Shift+B**; open both, fix Broken.cs and delete Doomed.cs from outside; **Ctrl+Shift+B**.',
                expect: 'The first build lists both errors and the two warnings; the second succeeds and the Error List lists only the two warnings.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const core = ctx.at('src/Shop.Core');
                const orders = join(core, 'Orders');
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
                writeFileSync(join(orders, 'Broken.cs'), classText('Broken', '    public int Value = "not a number";\n'));
                writeFileSync(join(orders, 'Doomed.cs'), classText('Doomed', '    public int Value = "not a number either";\n'));
                const dll = ctx.at(debugOutput('src/Shop.Core', 'Shop.Core'));
                await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
                await ctx.win.keyboard.press('Control+Shift+b');
                const listed = await openErrorList(ctx);
                const both = rows => rows.filter(r => /^CS0029/.test(r)).length === 2 && rows.some(r => /Broken\.cs/.test(r)) && rows.some(r => /Doomed\.cs/.test(r));
                ctx.record('both-errors-listed', await ctx.waitFor(async () => both(await listed()), 240, 1000), json(await listed()));
                // Both open in an editor (with the C# extension their entries are then the language server's), fixed and deleted from outside;
                // the next build succeeds
                await openFile(ctx, 'Broken.cs');
                await openFile(ctx, 'Doomed.cs');
                writeFileSync(join(orders, 'Broken.cs'), classText('Broken', '    public int Value = 42;\n'));
                rmSync(join(orders, 'Doomed.cs'));
                await treeMatchesDisk(ctx, 'tree-matches-disk', 'Doomed.cs leaves the tree', ['Shop.Core', 'Orders'], orders);
                const before = existsSync(dll) ? statSync(dll).mtimeMs : 0;
                // the first build may still run (it lists its errors before it ends): startBuild presses again until it builds
                if (!await startBuild(ctx, 240)) throw new Error('the build before did not end within 240 s: Ctrl+Shift+B asks which instance to terminate');
                ctx.record('build-succeeds', await ctx.waitFor(() => existsSync(dll) && statSync(dll).mtimeMs > before, 240, 1000), dll);
                const warningsOnly = rows => json(rows.map(r => r.split(' ')[0])) === json(['CS0168', 'CS8602']);
                // known on Windows: the deleted Doomed.cs's live error stays while its editor is open (#210): XFAIL there until fixed
                if (process.platform === 'win32') ctx.knownIssue('only-the-warnings', 210, "a deleted file's error stays in the Error List while its editor is open");
                ctx.record('only-the-warnings', await ctx.waitFor(async () => warningsOnly(await listed()), 60, 500), json(await listed()));
            },
            expect: recorded(['tree-matches-disk', 'both-errors-listed', 'build-succeeds', 'only-the-warnings']),
        },
        {
            id: '10.10', title: 'A Directory.Build.props edited from outside above a project under build/, packages/ and other/: the linked file shows (#75)', budget: 180, detour: true,
            tour: {
                do: 'Add projects build/_build, packages/Lib and other/Fresh to Contoso.slnx, each with a Directory.Build.props above it; edit each props file from outside to link a file into its project.',
                expect: 'Each linked file shows in its project without a reload (the watchers no longer skip folders named build or packages).',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                for (const [folder, name, file] of PLACES) {
                    mkdirSync(join(ctx.at(file), '..'), { recursive: true });
                    writeFileSync(ctx.at(file), project());
                    mkdirSync(ctx.at('shared'), { recursive: true });
                    writeFileSync(ctx.at(`shared/${name}.txt`), `${name}\n`);
                    writeFileSync(ctx.at(folder, 'Directory.Build.props'), '<Project>\n</Project>\n');
                }
                const slnx = ctx.at('Contoso.slnx');
                writeFileSync(slnx, readFileSync(slnx, 'utf8').replace('<Folder Name="/src/">', PLACES.map(([, , file]) => `<Project Path="${file}" />\n  `).join('') + '<Folder Name="/src/">'));
                const tree = await ctx.tree();
                for (const [, name] of PLACES) {
                    if (!await ctx.waitFor(async () => await ctx.L.rowByName(tree, name).count() > 0, 30, 250)) throw new Error(`${name} did not show`);
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', name]);
                }
                await ctx.L.settle(ctx.win, tree);
                for (const [, name] of PLACES) ctx.record('before-no-link', await ctx.L.rowByName(tree, `${name}Linked.txt`).count() === 0, `${name}Linked.txt shows`);
                // One at a time: an evaluation of one project must not hide a missed one
                for (const [folder, name] of PLACES) {
                    writeFileSync(ctx.at(folder, 'Directory.Build.props'),
                        `<Project>\n  <ItemGroup>\n    <None Include="$(MSBuildThisFileDirectory)../shared/${name}.txt" Link="${name}Linked.txt" />\n  </ItemGroup>\n</Project>\n`);
                    ctx.record('link-shows', await ctx.waitFor(async () => await ctx.L.rowByName(tree, `${name}Linked.txt`).count() > 0, 20, 250), `${folder}: ${name}Linked.txt not shown`);
                }
            },
            expect: recorded(['before-no-link', 'link-shows']),
        },
    ],
};
