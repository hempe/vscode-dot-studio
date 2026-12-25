// Side tour S-netfx-mono-hidden: check-net472-tests.mjs's "without Mono" half (docs/tests.md, ".NET Framework test projects"): the two
// net472 test projects (xUnit v2 on VSTest, xUnit v3 on Microsoft.Testing.Platform) in a VS Code that cannot find Mono. The old check ran
// it on CI's Ubuntu, which had no Mono; here VS Code starts with a PATH of its own in which every folder that holds a `mono` is swapped for
// a stand-in folder of links to everything else in it (helpers/p7-netfx.mjs MONO_HIDDEN), so the tour runs the same on a machine with
// Mono installed (the netfx lane installs mono-complete for S-netfx). Only this VS Code and the processes it starts (dotnet, VSTest) get
// that PATH (launch.env; --force-disable-user-env keeps VS Code from taking a login shell's PATH instead); the run's own environment and
// the other side tours keep theirs.
// - the Testing view lists both projects (their tests need Mono to be read, so discovery may show the projects only)
// - Run All: the run's output (the Test Results view) says that .NET Framework test projects need Mono
// Windows runs .NET Framework natively: both assertions are n/a there (ctx.notApplicable). The unit test
// src/test/unit/services/testing/monoVsTest.test.ts keeps the message's wording.
//
// Fixtures -> how they enter the chain: `fixture:net-framework` without its projects and solutions (`rename` to null), in a folder Fx,
// with S-netfx's two net472 test projects and Fx.slnx naming them (`fixture.files`).
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { json, recorded, runIn } from '../steps-lib.mjs';
import { testing } from '../helpers/p7.mjs';
import { FX_FILES, makeMonoHidden, MONO_HIDDEN, monoFoldersIn, monoHiddenPath, outputText, windows } from '../helpers/p7-netfx.mjs';

const FILES = {
    'Fx.slnx': '<Solution>\n  <Project Path="Fx.XUnit2/Fx.XUnit2.csproj" />\n  <Project Path="Fx.XUnit3/Fx.XUnit3.csproj" />\n</Solution>\n',
    ...Object.fromEntries(Object.entries(FX_FILES).map(([path, text]) => [path.replace(/^Fx\//, ''), text])),
};
const NOT_HERE = 'Windows runs .NET Framework tests natively, without Mono';

export default {
    id: 'S-netfx-mono-hidden', title: '.NET Framework test projects in a VS Code without Mono on its PATH', from: 'fixture:net-framework',
    fixture: {
        folder: 'Fx',
        rename: { 'NetFramework.sln': null, 'NetFramework.slnx': null, 'Legacy.App': null, 'Multi.Lib': null },
        files: FILES,
    },
    leaves: 'Fx restored and built, its tests not run (Mono missing); the stand-in folders are deleted when the run ends',
    // --force-disable-user-env: VS Code started outside a terminal reads the environment of a login shell for its extension host, whose PATH
    // (from /etc/profile) has /usr/bin with mono again (the first local run: the tests ran under Mono)
    launch: { csharp: true, ownHome: true, args: ['--password-store=basic', '--force-disable-user-env'], ...(windows ? {} : { env: { PATH: monoHiddenPath() } }) },
    steps: [
        {
            id: 'S-netfx-mono-hidden.1', title: 'Mono hidden from this VS Code\'s PATH; Fx restored; the window reloaded', budget: 420,
            tour: {
                do: 'Start VS Code with a PATH without Mono (each folder with a `mono` swapped for links to the rest of it); `dotnet restore Fx.slnx`; **Developer: Reload Window**.',
                expect: 'No folder of that PATH holds a mono; dotnet is still found.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                if (windows) { ctx.notApplicable('mono-hidden', NOT_HERE); return; }
                makeMonoHidden();
                const path = monoHiddenPath();
                const dotnet = path.split(delimiter).filter(dir => dir && existsSync(join(dir, 'dotnet')));
                ctx.record('mono-hidden', monoFoldersIn(path).length === 0 && dotnet.length > 0,
                    `swapped ${json(MONO_HIDDEN)}; mono still in ${json(monoFoldersIn(path))}; dotnet in ${json(dotnet)}`);
                const restored = await runIn(ctx, 'dotnet', ['restore', 'Fx.slnx', '--disable-build-servers'], { seconds: 300 });
                if (restored.code !== 0) ctx.note(`dotnet restore: ${restored.out.slice(-600)}`);
                // the extension host and the C# server again: they started before the stand-in folders existed (dotnet was not found)
                await L.runCommand(win, 'Developer: Reload Window');
                await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
                await L.settle(win, await ctx.tree());
            },
            expect: recorded(['mono-hidden']),
        },
        {
            id: 'S-netfx-mono-hidden.2', title: 'Without Mono the Testing view lists both net472 projects', budget: 420,
            tour: { do: 'Open the **Testing** view; **Refresh Tests**.', expect: 'Fx.XUnit2 and Fx.XUnit3 are listed (their tests may be missing: reading them needs Mono).', doc: 'docs/tests.md' },
            run: async ctx => {
                const { win } = ctx;
                if (windows) { ctx.notApplicable('projects-listed', NOT_HERE); return; }
                const t = await testing(ctx);
                await t.show();
                await ctx.waitFor(async () => (await t.rowTexts()).some(text => text.includes('Fx.XUnit')), 120);
                await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                // discovery lists the projects; whether it also says why their tests are missing varies (CI run 50165118541: the projects only)
                const both = async () => { const rows = await t.rowTexts(); return ['Fx.XUnit2', 'Fx.XUnit3'].every(name => rows.some(row => row.includes(name))); };
                await ctx.waitFor(both, 120, 1000);
                ctx.record('projects-listed', await both(), json(await t.rowTexts()));
            },
            expect: recorded(['projects-listed']),
        },
        {
            id: 'S-netfx-mono-hidden.3', title: 'Without Mono Run All Tests says .NET Framework test projects need Mono', budget: 420,
            tour: { do: '**Run All Tests**; open the **Test Results** view.', expect: '".NET Framework test projects need Mono outside Windows, and `mono` is not on the PATH ..."', doc: 'docs/tests.md' },
            run: async ctx => {
                const { win, L } = ctx;
                if (windows) { ctx.notApplicable('mono-needed', NOT_HERE); return; }
                await (await testing(ctx)).show();
                await win.getByRole('button', { name: /^Run Tests$|Run All Tests/i }).first().click();
                // the Test Results panel (the chain's settings never open it by themselves); the editor area focused first, not the
                // Testing view's filter (S-netfx.6: the palette's text went into the filter)
                await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
                await L.runCommand(win, 'Test Results: Focus on Test Results View');
                // the run's output, as the old check read it (discovery's rows may say it already: they do not count here)
                const said = await ctx.waitFor(async () => /need Mono/.test(await outputText(ctx)), 180, 1000);
                const text = await outputText(ctx);
                ctx.note(`the run's output: ${text.slice(Math.max(0, text.indexOf('need Mono') - 200), text.indexOf('need Mono') + 300)}`);
                ctx.record('mono-needed', said, text.slice(-1500));
            },
            expect: recorded(['mono-needed']),
        },
    ],
};
