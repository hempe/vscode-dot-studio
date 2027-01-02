// Chapter 3, part g: the Configuration Manager's grid against `dotnet build`, on Contoso.slnx and on a .sln of Shop.Core and Shop.Web
// (check-configuration-grid.mjs's "[slnx] configurations" and "[sln] configurations", moved in nearly as they were: one step per kind, its
// assertions recorded with ctx.record under one slug for both kinds). The grid's Configuration decides which configuration a project builds
// in under `dotnet build` of the solution; Staging copied from Release (without "Create new project configurations") and renamed to Qa
// leaves the projects building in their own Release; the active configuration chosen in the tab is what Ctrl+Shift+B builds; the last
// configuration cannot be removed. The fixture's own parts (the Platform column, a project's platforms, the solution lists with project
// entries) are in the side tour S-configurations. The last step opens Contoso.slnx as in the sample again.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, json, recorded, removeWhenFree, sampleText, tfm } from '../steps-lib.mjs';
import { configurationManager } from '../helpers/p3.mjs';

const SAMPLE = 'scripts/screenshots/sample';
const projectFiles = ctx => ['src', 'tests'].flatMap(dir => readdirSync(join(ctx.L.repo, SAMPLE, dir)).map(name => `${dir}/${name}/${name}.csproj`))
    .filter(path => existsSync(join(ctx.L.repo, SAMPLE, path)));
async function openSolution(ctx, name) {
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, new RegExp(`^${name.replace(/\./g, '\\.')}`), 30);
}

/** One kind's run of check-configuration-grid.mjs's configurations part */
async function configurations(ctx, kind) {
    try {
        await configurationsOf(ctx, kind);
    } finally {
        // Debug active again whatever happened: the active configuration is kept in the workspace's state, past a reset and into the
        // chapters after this one (a Release left active made chapter 10's builds write bin/Release)
        await debugActive(ctx).catch(error => ctx.note(`Debug could not be made active again: ${error.message}`));
    }
}
/** The tree's configuration menu > Debug, unless Debug is active */
async function debugActive(ctx) {
    const tree = await ctx.tree();
    const button = tree.getByRole('button', { name: 'Solution Configuration' });
    await button.click({ timeout: 5000 });
    const debug = tree.getByRole('menuitemradio', { name: 'Debug', exact: true });
    await debug.waitFor({ timeout: 5000 });
    if (await debug.getAttribute('aria-checked') === 'true') await ctx.win.keyboard.press('Escape');
    else await debug.click();
}
async function configurationsOf(ctx, kind) {
    const solution = `Contoso.${kind}`;
    const text = () => readFileSync(ctx.at(solution), 'utf8');
    // A project built in a configuration since the last clean: its assembly written after it (on Windows a bin/Debug folder could still
    // be there after the clean, Windows CI 51709236308: the folder alone did not tell)
    let cleaned = 0;
    const built = (project, configuration) => {
        const dll = ctx.at('src', project, 'bin', configuration, tfm(), `${project}.dll`);
        return existsSync(dll) && statSync(dll).mtimeMs >= cleaned;
    };
    const clean = async () => {
        cleaned = Date.now() - 1000;
        for (const p of ['Shop.Core', 'Shop.Web']) for (const d of ['bin', 'obj']) await removeWhenFree(ctx, ctx.at('src', p, d));
    };
    await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...');
    const cm = await configurationManager(ctx, 30);
    ctx.record('tab-opens', !!cm, kind);
    if (!cm) return;
    /** A grid's dropdown set; until the file says so (`written`) */
    const pick = async (label, option, written) => {
        await cm.getByLabel(label, { exact: true }).click();
        await cm.getByRole('option', { name: option, exact: true }).click();
        if (written) await ctx.waitFor(() => written(text()), 15, 250);
    };
    // Debug active (a step that failed before may have left Release active: the grid then edits Release's mapping)
    const active = () => cm.getByLabel('Active solution configuration', { exact: true }).innerText({ timeout: 1000 }).catch(() => '');
    if (!/Debug/.test(await active())) {
        await pick('Active solution configuration', 'Debug');
        await ctx.waitFor(async () => /Debug/.test(await active()), 10, 250);
    }
    const coreRelease = kind === 'sln' ? /\.Debug\|Any CPU\.ActiveCfg = Release\|Any CPU/ : /Shop\.Core\.csproj">(?:(?!<\/Project>)[\s\S])*Project="Release"/;

    // The grid's Configuration against dotnet build
    await pick('Shop.Core configuration', 'Release', t => coreRelease.test(t));
    await clean();
    await ctx.L.sh(ctx.ws, `dotnet build ${solution} -c Debug -nologo`);
    ctx.record('grid-configuration-builds', built('Shop.Core', 'Release') && !built('Shop.Core', 'Debug') && built('Shop.Web', 'Debug'),
        `${kind}: Core Release ${built('Shop.Core', 'Release')} Debug ${built('Shop.Core', 'Debug')}; Web Debug ${built('Shop.Web', 'Debug')}`);
    await pick('Shop.Core configuration', 'Debug', t => !coreRelease.test(t));

    // Add Staging copying Release, rename it: the projects keep building in Release (without "Create new project configurations")
    await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
    await cm.getByLabel('Create new project configurations').uncheck();
    await cm.getByLabel('New configuration name').fill('Staging');
    await cm.getByLabel('Copy settings from', { exact: true }).click();
    await cm.getByRole('option', { name: 'Release', exact: true }).click();
    await cm.getByRole('button', { name: 'Add', exact: true }).click();
    await ctx.waitFor(async () => await cm.getByLabel('Rename Staging').count() === 1 && /Staging/.test(text()), 15, 250);
    await cm.getByLabel('Rename Staging').click();
    await cm.getByLabel('New name for Staging').fill('Qa');
    await cm.getByLabel('New name for Staging').press('Enter');
    ctx.record('renamed-qa', await ctx.waitFor(async () => await cm.getByLabel('Rename Qa').count() === 1, 15, 250), `${kind}: ${text().slice(-500)}`);
    // the file written before dotnet build reads it
    await ctx.waitFor(() => /Qa/.test(text()) && !/Staging/.test(text()), 15, 250);
    await clean();
    const qaBuild = await ctx.L.sh(ctx.ws, `dotnet build ${solution} -c Qa -nologo`);
    ctx.record('qa-builds-release', built('Shop.Core', 'Release') && built('Shop.Web', 'Release') && !built('Shop.Core', 'Qa'),
        `${kind}: Core Release ${built('Shop.Core', 'Release')} Qa ${built('Shop.Core', 'Qa')}; Web Release ${built('Shop.Web', 'Release')}\n${qaBuild.slice(-700)}\n${text().slice(0, 1500)}`);

    // The active configuration chosen in the tab is what Ctrl+Shift+B builds
    await pick('Active solution configuration', 'Release');
    await ctx.waitFor(async () => /Release/.test(await cm.getByLabel('Active solution configuration', { exact: true }).innerText({ timeout: 1000 }).catch(() => '')), 10, 250);
    await clean();
    // (the key from the tab, as the check pressed it: the editor part is under the tab's webview, a click there does not reach it)
    await ctx.win.keyboard.press('Control+Shift+b');
    await ctx.waitFor(() => built('Shop.Web', 'Release'), 180, 1000);
    ctx.record('ctrl-shift-b-active', built('Shop.Web', 'Release') && !built('Shop.Web', 'Debug'), `${kind}: Web Release ${built('Shop.Web', 'Release')} Debug ${built('Shop.Web', 'Debug')}`);
    await pick('Active solution configuration', 'Debug');
    await ctx.waitFor(async () => /Debug/.test(await cm.getByLabel('Active solution configuration', { exact: true }).innerText({ timeout: 1000 }).catch(() => '')), 10, 250);

    // Remove until one is left: the last cannot be removed
    for (const name of ['Qa', 'Release']) {
        await cm.getByLabel(`Remove ${name}`).click();
        const dialog = await ctx.L.modal(ctx.win, 2);
        if (dialog) { const button = dialog.buttons.find(b => /^(Remove|Delete|Yes)$/.test(b)); if (button) await dialog.press(button); }
        await ctx.waitFor(async () => await cm.getByLabel(`Remove ${name}`).count() === 0, 15, 250);
    }
    ctx.record('last-cannot-be-removed', await ctx.waitFor(() => cm.getByLabel('Remove Debug').isDisabled({ timeout: 1000 }).catch(() => false), 10, 250),
        `${kind}: ${await cm.locator('.names').first().innerText().catch(() => '')}`);
    ctx.record('file-without-them', await ctx.waitFor(() => !/\|(Release|Qa)\b|"(Release|Qa)"/.test(text()), 15, 250), `${kind}: ${text().slice(-600)}`);
}
const SLUGS = ['tab-opens', 'grid-configuration-builds', 'renamed-qa', 'qa-builds-release', 'ctrl-shift-b-active', 'last-cannot-be-removed', 'file-without-them'];

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    steps: [
        {
            id: '3.56', title: '[slnx] The grid\'s Configuration, a renamed copy of Release and the active configuration against the builds; the last one stays', budget: 1200,
            tour: {
                do: 'In the Configuration Manager set **Shop.Core** to Release and run `dotnet build -c Debug`; add **Staging** copied from Release (no new project configurations), rename it **Qa**, `dotnet build -c Qa`; pick **Release** as the active configuration and press **Ctrl+Shift+B**; remove Qa and Release.',
                expect: 'Shop.Core builds in Release under Debug; under Qa the projects build in their own Release; Ctrl+Shift+B builds Release; with Debug the only one its Remove is disabled and the file has no Release or Qa.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await configurations(ctx, 'slnx');
            },
            expect: recorded(SLUGS),
        },
        {
            id: '3.57', title: 'Clean-up: Contoso.slnx and the project files as in the sample, Shop.Core and Shop.Web built again', budget: 600, cleanup: '3.56',
            tour: { do: '(the sample as it was: the tab closed, the files put back, built)', expect: 'Contoso.slnx is as in the sample; Shop.Web has its Debug output.' },
            run: async ctx => {
                await fresh(ctx);
                for (const path of ['Contoso.slnx', ...projectFiles(ctx)]) if (readFileSync(ctx.at(path), 'utf8') !== sampleText(ctx, path)) writeFileSync(ctx.at(path), sampleText(ctx, path));
                await ctx.L.sh(ctx.ws, 'dotnet build Contoso.slnx -c Debug -nologo');
            },
            expect: [{ id: '3.57/sample-again', check: async ctx => ({ ok: readFileSync(ctx.at('Contoso.slnx'), 'utf8') === sampleText(ctx, 'Contoso.slnx') && existsSync(ctx.at('src/Shop.Web/bin/Debug')), detail: readFileSync(ctx.at('Contoso.slnx'), 'utf8').slice(0, 300) }) }],
        },
        {
            id: '3.58', title: '[sln] The same on Contoso.sln (Shop.Core and Shop.Web)', budget: 1200,
            tour: {
                do: 'Replace Contoso.slnx with Contoso.sln of Shop.Core and Shop.Web and open it; the same as on the .slnx.',
                expect: 'The same results, written as the .sln\'s ProjectConfigurationPlatforms lines.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                await fresh(ctx);
                // the solution row's context (its node ID, opaque) tells the .slnx's row from the .sln's, which has the same name
                const solutionRow = async () => ctx.L.rowByName(await ctx.tree(), 'Contoso').getAttribute('data-vscode-context', { timeout: 1000 }).catch(() => null);
                const slnxRow = await solutionRow();
                rmSync(ctx.at('Contoso.slnx'));
                ctx.L.writeSln(ctx.ws, 'Contoso.sln', { '': ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Web/Shop.Web.csproj'] });
                await openSolution(ctx, 'Contoso.sln');
                const tree = await ctx.tree();
                // Contoso.sln is a solution the window has not shown before: its row comes closed (the expanded rows are remembered per
                // solution), so it is opened first; waiting for Shop.Web below the closed row ran its 60 s each run (2026-12-30: the tree
                // showed only "Contoso , 2 warnings")
                await ctx.waitFor(async () => { const row = await solutionRow(); return !!row && row !== slnxRow; }, 60, 500);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso']);
                if (!await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Shop.Web').count() > 0 && await ctx.L.rowByName(tree, 'Shop.Api').count() === 0, 60, 500)) ctx.note(`the tree did not show Contoso.sln: ${JSON.stringify((await tree.locator('[data-vscode-context]').allInnerTexts().catch(e => [e.message])).map(t => t.replace(/\s+/g, ' ').trim()).slice(0, 20))}`);
                await configurations(ctx, 'sln');
            },
            expect: recorded(SLUGS),
        },
        {
            id: '3.59', title: 'Clean-up: Contoso.slnx open again, Contoso.sln gone, built', budget: 600, cleanup: '3.58',
            tour: { do: '(the sample as it was: Contoso.sln deleted, Contoso.slnx back and opened, built)', expect: 'The solution row says Contoso with every project.' },
            run: async ctx => {
                await fresh(ctx);
                rmSync(ctx.at('Contoso.sln'), { force: true });
                for (const path of ['Contoso.slnx', ...projectFiles(ctx)]) if (!existsSync(ctx.at(path)) || readFileSync(ctx.at(path), 'utf8') !== sampleText(ctx, path)) writeFileSync(ctx.at(path), sampleText(ctx, path));
                await openSolution(ctx, 'Contoso.slnx');
                await ctx.L.sh(ctx.ws, 'dotnet build Contoso.slnx -c Debug -nologo');
            },
            expect: [{
                id: '3.59/whole-solution',
                check: async ctx => {
                    const tree = await ctx.tree();
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                    const ok = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Shop.Api').count() > 0, 30, 250);
                    return { ok: ok && !existsSync(ctx.at('Contoso.sln')), detail: json((await ctx.L.rows(tree)).map(r => r.name)) };
                },
            }],
        },
    ],
};
