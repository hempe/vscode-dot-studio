// Chapter 4, part b (P5 of the chain migration): the rest of check-convert-cpm.mjs on Contoso, after chapter 4's own conversion (4.11)
// and its clean-up: the NuGet manager after Use the Highest Version, a second run refused, and Keep Them as VersionOverride (Cancel in
// the preview, then Convert). Both conversions are detours: the workspace is the sample again afterwards, and 4.202 restores it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, recorded, runIn } from '../steps-lib.mjs';

const SAMPLE = 'scripts/screenshots/sample';
const MENU = 'Convert to Central Package Management...';
const NUNIT = 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj';
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
/** The project files of the sample (paths in the workspace) */
const projectFiles = ctx => {
    const out = [];
    const walk = dir => {
        for (const name of readdirSync(join(ctx.L.repo, SAMPLE, dir))) {
            const rel = `${dir}/${name}`;
            if (statSync(join(ctx.L.repo, SAMPLE, rel)).isDirectory()) { if (!['bin', 'obj'].includes(name)) walk(rel); } else if (name.endsWith('.csproj')) out.push(rel);
        }
    };
    walk('src');
    walk('tests');
    return out;
};
const versioned = ctx => projectFiles(ctx).filter(p => /<PackageReference\b[^>]*\sVersion\s*=/.test(read(ctx, p)));
const restore = ctx => runIn(ctx, 'dotnet', ['restore', 'Contoso.slnx', '-v', 'q', '-nologo'], { seconds: 600 });

/** The solution's NuGet manager, Installed tab, the details of a package: the text of the manager (check-convert-cpm.mjs's managerDetails) */
async function managerDetails(ctx, id) {
    const { win, L } = ctx;
    const manager = await L.openNuGetManager(win);
    await manager.getByRole('tab', { name: 'Installed' }).click();
    await manager.getByText(/Top-level packages \(\d+\)/).waitFor({ timeout: 90000 });
    await manager.getByText(id, { exact: true }).first().click();
    let text = '';
    await ctx.waitFor(async () => /Version set centrally|override/i.test(text = await manager.locator('body').innerText({ timeout: 1000 })), 30);
    return text;
}

/** The conversion's first question answered with `answer` (from the solution's context menu); the preview's dialog */
async function convert(ctx, answer) {
    const { win, L } = ctx;
    await L.contextMenu(win, await ctx.tree(), 'Contoso', [MENU]);
    const question = await L.modal(win, 30);
    if (!question) throw new Error('Convert to Central Package Management... asked nothing');
    await question.press(answer);
    return L.modal(win, 15);
}

export default {
    id: 4, title: 'NuGet', from: 'checkpoint-2',
    steps: [
        {
            id: '4.200', title: 'Convert with Use the Highest Version: the NuGet manager says the version is set centrally; a second run refuses (the solution has a Directory.Packages.props)', budget: 420, detour: true,
            tour: {
                do: 'Right-click **Contoso** > **Convert to Central Package Management...**, **Use the Highest Version**, **Convert**; open the solution\'s NuGet manager > **Installed** > **Microsoft.NET.Test.Sdk**; run **Convert to Central Package Management...** again.',
                expect: 'The details say "Version set centrally in Directory.Packages.props"; the second run says the solution already has a Directory.Packages.props.',
                doc: 'docs/nuget.md#convert-to-central-package-management',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                const preview = await convert(ctx, 'Use the Highest Version');
                await preview.press('Convert');
                await ctx.file('Directory.Packages.props', /<\/Project>/, 60);
                await ctx.waitFor(() => versioned(ctx).length === 0, 60);
                await L.waitForToast(win, /Converted to Central Package Management/, 300);
                await L.clearToasts(win);
                const details = await managerDetails(ctx, 'Microsoft.NET.Test.Sdk');
                ctx.record('the-nuget-manager-says-the-version', /Version set centrally in Directory\.Packages\.props/.test(details), details.slice(-800));
                // Again: refused
                await L.contextMenu(win, await ctx.tree(), 'Contoso', [MENU]);
                const refusal = await L.modal(win, 30);
                ctx.record('a-second-run-refuses-the-solution', !!refusal && /already has a Directory\.Packages\.props/.test(refusal.text), refusal?.text);
                await refusal?.press('OK').catch(() => win.keyboard.press('Escape'));
            },
            expect: recorded(['the-nuget-manager-says-the-version', 'a-second-run-refuses-the-solution']),
        },
        {
            id: '4.201', title: 'Convert with Keep Them as VersionOverride: Cancel in the preview writes nothing; Convert keeps 17.14.0 as VersionOverride in the NUnit project, the central version is 17.14.1', budget: 420, detour: true,
            tour: {
                do: 'Right-click **Contoso** > **Convert to Central Package Management...**, **Keep Them as VersionOverride**, **Cancel**; again, **Convert**.',
                expect: 'The preview lists "Kept as VersionOverride: Shop.Core.NUnitTests.csproj: Microsoft.NET.Test.Sdk 17.14.0"; Cancel writes nothing; then Shop.Core.NUnitTests.csproj has VersionOverride="17.14.0", Directory.Packages.props 17.14.1, and the solution restores.',
                doc: 'docs/nuget.md#convert-to-central-package-management',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                const before = read(ctx, NUNIT);
                let preview = await convert(ctx, 'Keep Them as VersionOverride');
                ctx.record('the-preview-lists-the-kept-version', !!preview && /Kept as VersionOverride:[\s\S]*Shop\.Core\.NUnitTests\.csproj: Microsoft\.NET\.Test\.Sdk 17\.14\.0/.test(preview.text), preview?.text);
                await preview.press('Cancel');
                await win.waitForTimeout(1500); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
                ctx.record('cancel-in-the-preview-writes-nothing', !existsSync(ctx.at('Directory.Packages.props')) && read(ctx, NUNIT) === before);

                preview = await convert(ctx, 'Keep Them as VersionOverride');
                await preview.press('Convert');
                ctx.record('directory-packages-props-is-written', await ctx.waitFor(() => existsSync(ctx.at('Directory.Packages.props')), 30));
                // The project files are edited after the props file is there
                ctx.record('the-nunit-project-keeps-17-14', (await ctx.file(NUNIT, /<PackageReference Include="Microsoft\.NET\.Test\.Sdk" VersionOverride="17\.14\.0" \/>/, 30)).ok, read(ctx, NUNIT));
                const central = await ctx.file('Directory.Packages.props', /<PackageVersion Include="Microsoft\.NET\.Test\.Sdk" Version="17\.14\.1" \/>/, 30);
                ctx.record('the-central-version-is-17-14', central.ok, central.text || 'no file');
                const toast = await L.waitForToast(win, /Converted to Central Package Management/, 300);
                const toastText = toast ? await toast.innerText().catch(() => '') : '';
                ctx.record('the-restore-is-reported-as-done', /The solution restored/.test(toastText), toastText || 'no toast');
                await L.clearToasts(win);
            },
            expect: recorded(['the-preview-lists-the-kept-version', 'cancel-in-the-preview-writes-nothing', 'directory-packages-props-is-written', 'the-nunit-project-keeps-17-14', 'the-central-version-is-17-14', 'the-restore-is-reported-as-done']),
        },
        {
            id: '4.202', title: 'Clean-up: the sample restored again after the conversions (their edits were undone with the detours)', budget: 420, cleanup: '4.200',
            tour: { do: '(`dotnet restore`)', expect: 'The solution restores; no Directory.Packages.props.' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.restore202 = await restore(ctx);
            },
            expect: [{
                id: '4.202/sample-again',
                check: async ctx => ({ ok: ctx.state.restore202?.code === 0 && !existsSync(ctx.at('Directory.Packages.props')) && versioned(ctx).length > 0, detail: ctx.state.restore202?.out?.slice(-800) }),
            }],
        },
    ],
};
