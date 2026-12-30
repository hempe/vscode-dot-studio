// Chapter 3, part d: the rest of the Configuration Manager (check-configuration-manager.mjs, moved in nearly as it was: its assertions
// recorded with ctx.record). The grid's Build checkbox against `dotnet build` of the solution; configurations added, renamed and removed
// (the .slnx keeps every folder, project and file); a platform renamed and removed; the tab follows an edit of the solution file on disk;
// it opens from the solution's context menu and from the toolbar's configuration menu (Debug > Configuration Manager...). The last step
// puts Contoso.slnx and the project files back as in the sample.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, json, recorded, runIn, sampleText } from '../steps-lib.mjs';
import { configurationManager } from '../helpers/p3.mjs';

const SAMPLE = 'scripts/screenshots/sample';
const slnx = ctx => readFileSync(ctx.at('Contoso.slnx'), 'utf8');
const projectFiles = ctx => ['src', 'tests'].flatMap(dir => readdirSync(join(ctx.L.repo, SAMPLE, dir)).map(name => `${dir}/${name}/${name}.csproj`))
    .filter(path => existsSync(join(ctx.L.repo, SAMPLE, path)));
/** Contoso.slnx and every project file as in the sample (written in place: a replaced file reads as deleted to the solution's watcher) */
function asSample(ctx) {
    for (const path of ['Contoso.slnx', ...projectFiles(ctx)]) if (readFileSync(ctx.at(path), 'utf8') !== sampleText(ctx, path)) writeFileSync(ctx.at(path), sampleText(ctx, path));
}
const isSample = ctx => ['Contoso.slnx', ...projectFiles(ctx)].every(path => readFileSync(ctx.at(path), 'utf8') === sampleText(ctx, path));
/** The Configuration Manager open (from the palette unless a tab shows it already) */
async function openManager(ctx) {
    let cm = await configurationManager(ctx, 2);
    if (!cm) {
        await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...');
        cm = await configurationManager(ctx, 30);
    }
    if (!cm) throw new Error('the Configuration Manager did not open');
    return cm;
}
/** A confirmation that may follow a Remove */
async function confirmRemove(ctx) {
    const dialog = await ctx.L.modal(ctx.win, 2);
    if (dialog) { const button = dialog.buttons.find(b => /^(Remove|Delete|Yes)$/.test(b)); if (button) await dialog.press(button); }
}
const cmTabs = async ctx => (await ctx.L.editorTabs(ctx.win)).filter(t => /Configuration Manager/.test(t)).length;
async function closeTab(ctx) {
    for (let i = 0; i < 5 && await cmTabs(ctx) > 0; i++) {
        await ctx.win.locator('.tabs-container .tab').filter({ hasText: 'Configuration Manager' }).first().locator('.codicon-close, .tab-actions .action-label').first().click().catch(() => {});
        await ctx.waitFor(async () => await cmTabs(ctx) === 0, 3, 250);
    }
    return await cmTabs(ctx) === 0;
}

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    steps: [
        {
            id: '3.46', title: 'The grid\'s Build checkbox: Shop.Web unticked, dotnet build of the solution skips it', budget: 300,
            tour: { do: 'Run **.NET: Configuration Manager...**; untick **Build** of **Shop.Web**; run `dotnet build Contoso.slnx`; tick it again.', expect: 'Contoso.slnx says Shop.Web is not built; the build builds Shop.Core and not Shop.Web.', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                await fresh(ctx);
                const cm = await openManager(ctx);
                await cm.getByLabel('Shop.Web build').waitFor({ timeout: 15000 });
                await cm.getByLabel('Shop.Web build').evaluate(e => e.click());
                const { ok, text } = await ctx.file('Contoso.slnx', t => /Shop\.Web[\s\S]{0,200}Build[\s\S]{0,40}false/i.test(t) || /Project="src\/Shop\.Web\/Shop\.Web\.csproj"[^>]*>[\s\S]*?<Build[^>]*Project="false"/i.test(t), 30);
                ctx.record('file-says-not-built', ok, text.slice(-500));
                const { out } = await runIn(ctx, 'dotnet', ['build', 'Contoso.slnx', '--configuration', 'Debug', '-nologo'], { seconds: 240 });
                ctx.record('build-skips-it', /Shop\.Core/.test(out) && !/Shop\.Web\s+(net\d+\.0\s+)?succeeded|Shop\.Web -> |Shop\.Web\.dll/.test(out), out.split('\n').filter(l => /Shop\.Web/.test(l)).join(' | ') || out.slice(-400));
                await cm.getByLabel('Shop.Web build').evaluate(e => e.click());
                await ctx.file('Contoso.slnx', t => !/Project="src\/Shop\.Web\/Shop\.Web\.csproj"[^>]*>[\s\S]*?<Build[^>]*Project="false"/i.test(t), 15);
            },
            expect: recorded(['file-says-not-built', 'build-skips-it']),
        },
        {
            id: '3.47', title: 'Edit Configurations...: Staging added (the .slnx keeps everything), renamed to Qa, removed', budget: 120,
            tour: {
                do: 'Click **Edit Configurations...**, add **Staging**; rename it to **Qa**; remove it.',
                expect: 'Staging is listed and in Contoso.slnx with every folder, project and file kept; renamed, the solution side says Qa (the projects keep Debug); removed, it is gone from the list and the file.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                const cm = await openManager(ctx);
                const original = sampleText(ctx, 'Contoso.slnx');
                await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
                await cm.getByLabel('New configuration name').fill('Staging');
                await cm.getByRole('button', { name: 'Add', exact: true }).click();
                ctx.record('staging-listed', await ctx.waitFor(async () => await cm.getByLabel('Rename Staging').count() === 1, 15, 250), `${await cm.getByLabel('Rename Staging').count()} rows`);
                const { ok, text } = await ctx.file('Contoso.slnx', t => /Staging/.test(t) && (original.match(/(Path|Name)="[^"]+"/g) ?? []).every(a => t.includes(a)), 15);
                ctx.record('staging-in-file', ok, text.slice(-600));
                await cm.getByLabel('Rename Staging').click();
                await cm.getByLabel('New name for Staging').fill('Qa');
                await cm.getByLabel('New name for Staging').press('Enter');
                // the projects keep their own configuration name (Project="Debug", copied from the active one), only the solution side changes
                const renamed = await ctx.waitFor(async () => await cm.getByLabel('Rename Qa').count() === 1 && /Solution="Qa\|/.test(slnx(ctx)) && !/Solution="Staging\|/.test(slnx(ctx)), 15, 250);
                ctx.record('rename', renamed, `${await cm.locator('.names').innerText({ timeout: 1000 }).catch(() => '')} | ${slnx(ctx).slice(-300)}`);
                await cm.getByLabel(renamed ? 'Remove Qa' : 'Remove Staging').click();
                await confirmRemove(ctx);
                const removed = await ctx.waitFor(async () => await cm.getByLabel(/Remove (Qa|Staging)/).count() === 0 && !/Solution="(Qa|Staging)\|/.test(slnx(ctx)), 15, 250);
                ctx.record('removed', removed, `${await cm.getByLabel(/Remove (Qa|Staging)/).count()} rows | ${slnx(ctx).slice(-300)}`);
            },
            expect: recorded(['staging-listed', 'staging-in-file', 'rename', 'removed']),
        },
        {
            id: '3.48', title: 'Edit Platforms...: x64 added, renamed to arm64, removed', budget: 120,
            tour: { do: 'Click **Edit Platforms...**, add **x64**; rename it to **arm64**; remove it.', expect: 'x64 is listed, in the file and the platform dropdown appears; renamed arm64 in the list and the file; removed, gone from both.', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                const cm = await openManager(ctx);
                await cm.getByRole('button', { name: 'Edit Platforms...' }).click();
                await cm.getByLabel('New platform name').fill('x64');
                await cm.getByRole('button', { name: 'Add', exact: true }).last().click();
                ctx.record('x64-listed', await ctx.waitFor(async () => await cm.getByLabel('Rename x64').count() === 1, 15, 250), `${await cm.getByLabel('Rename x64').count()} rows`);
                const { ok, text } = await ctx.file('Contoso.slnx', /Platform Name="x64"/, 15);
                ctx.record('x64-in-file', ok, text.slice(0, 600));
                ctx.record('dropdown-appears', await ctx.waitFor(async () => await cm.getByLabel('Active solution platform').count() > 0, 15, 250), `${await cm.getByLabel('Active solution platform').count()} dropdowns`);
                await cm.getByLabel('Rename x64').click();
                await cm.getByLabel('New name for x64').fill('arm64');
                await cm.getByLabel('New name for x64').press('Enter');
                ctx.record('platform-rename', await ctx.waitFor(async () => await cm.getByLabel('Rename arm64').count() === 1 && /Platform Name="arm64"/.test(slnx(ctx)) && !/Platform Name="x64"/.test(slnx(ctx)), 15, 250),
                    `${await cm.getByLabel('Rename arm64').count()} rows | ${slnx(ctx).slice(-300)}`);
                await cm.getByLabel('Remove arm64').click();
                await confirmRemove(ctx);
                ctx.record('platform-removed', await ctx.waitFor(async () => await cm.getByLabel('Rename arm64').count() === 0 && !/arm64/.test(slnx(ctx)), 15, 250),
                    `${await cm.getByLabel('Rename arm64').count()} rows | ${slnx(ctx).slice(-300)}`);
            },
            expect: recorded(['x64-listed', 'x64-in-file', 'dropdown-appears', 'platform-rename', 'platform-removed']),
        },
        {
            id: '3.49', title: 'The tab follows an edit of Contoso.slnx on disk', budget: 60,
            tour: { do: 'Write a configuration **Disk** into Contoso.slnx from outside.', expect: 'The tab lists Disk.', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                const cm = await openManager(ctx);
                writeFileSync(ctx.at('Contoso.slnx'), sampleText(ctx, 'Contoso.slnx').replace('<Solution>', '<Solution>\n  <Configurations>\n    <BuildType Name="Debug" />\n    <BuildType Name="Disk" />\n  </Configurations>'));
                const ok = await ctx.waitFor(async () => await cm.getByLabel('Rename Disk').count() === 1, 15, 250);
                ctx.record('follows-disk', ok, `${(await cm.locator('.names').first().innerText({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' ')} | file has Disk: ${/Disk/.test(slnx(ctx))}`);
            },
            expect: recorded(['follows-disk']),
        },
        {
            id: '3.50', title: 'The tab closes; the solution\'s context menu and the toolbar\'s configuration menu open it again', budget: 90,
            tour: {
                do: 'Close the tab; right-click **Contoso** > **Configuration Manager...**; close it; the toolbar\'s **Debug** > **Configuration Manager...**.',
                expect: 'Each opens the Configuration Manager tab.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                await openManager(ctx);
                const tree = await ctx.tree();
                const opened = () => ctx.waitFor(async () => await cmTabs(ctx) === 1, 15, 250);
                ctx.record('tab-closes', await closeTab(ctx), json(await ctx.L.editorTabs(ctx.win)));
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Configuration Manager...']);
                ctx.record('from-context-menu', await opened(), json(await ctx.L.editorTabs(ctx.win)));
                ctx.record('tab-closes-again', await closeTab(ctx), json(await ctx.L.editorTabs(ctx.win)));
                await tree.getByRole('button', { name: 'Solution Configuration' }).click();
                await tree.getByRole('menuitem', { name: 'Configuration Manager...', exact: true }).click();
                ctx.record('from-toolbar-menu', await opened(), json(await ctx.L.editorTabs(ctx.win)));
            },
            expect: recorded(['tab-closes', 'from-context-menu', 'tab-closes-again', 'from-toolbar-menu']),
        },
        {
            id: '3.51', title: 'Clean-up: Contoso.slnx and the project files as in the sample again', budget: 60, cleanup: '3.46',
            tour: { do: '(the sample as it was: the tab closed, Contoso.slnx and the project files put back)', expect: 'Contoso.slnx and the project files are as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                asSample(ctx);
            },
            expect: [{ id: '3.51/sample-again', check: async ctx => ({ ok: isSample(ctx), detail: slnx(ctx) }) }],
        },
    ],
};
