// Side tour S-test-frameworks: a test framework whose runtime is not installed (docs/tests.md, "When the Testing view updates"), on
// src/__fixtures__/test-frameworks in a folder TestFrameworks (MSTestMtp: MSTest.Sdk on Microsoft.Testing.Platform, net10.0; MSTestVsTest;
// TUnitTests). net9.0 added to MSTestMtp's TargetFrameworks from outside VS Code comes as "not built yet"; Refresh Tests builds it, and
// with the .NET 9 runtime missing its item says "net9.0: the .NET 9.0 runtime is not installed" instead of dotnet's own output. Where the
// .NET 9 runtime is installed (some CI runners), the built runtimeconfig.json asks for a .NET 99.0 runtime instead, which no machine has
// (as check-test-explorer-project-changes.mjs). Carries tests-missing-runtime.png (S-test-frameworks.2), made by hand before 1.9. A HOME
// of its own (`ownHome`): the restore never reads the user's NuGet.Config.
import { execFileSync } from 'node:child_process';
import { readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseTests, expandTests, json, runIn, testRow, testRows, tfm } from '../steps-lib.mjs';

const MTP = 'MSTestMtp/MSTestMtp.csproj';
const rows = testRows;
const rowTexts = async ctx => (await rows(ctx).allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
const net9Missing = () => !/^Microsoft\.NETCore\.App 9\./m.test(execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8' }));

export default {
    id: 'S-test-frameworks', title: 'Test frameworks', from: 'test-frameworks',
    leaves: 'TestFrameworks built; MSTestMtp also targets net9.0 (or asks for .NET 99.0)',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-test-frameworks.1', title: 'The Testing view lists MSTestMtp, MSTestVsTest and TUnitTests (built)', budget: 600,
            tour: { do: 'Run `dotnet build TestFrameworks.slnx`; open the **Testing** view.', expect: 'The three test projects are listed.', doc: 'docs/tests.md' },
            run: async ctx => {
                await ctx.tree();
                ctx.state.build = await runIn(ctx, 'dotnet', ['build', 'TestFrameworks.slnx', '-v', 'q', '-nologo'], { seconds: 500 });
                const t = (await import('../../lib-testing.mjs')).testingView(ctx.win);
                await t.show();
                await ctx.waitFor(async () => { const texts = await rowTexts(ctx); return ['MSTestMtp', 'MSTestVsTest', 'TUnitTests'].every(n => texts.some(x => x.startsWith(n)) && !texts.some(x => x.includes('not built yet'))); }, 180);
            },
            expect: [
                { id: 'S-test-frameworks.1/builds', check: async ctx => ({ ok: ctx.state.build?.code === 0, detail: ctx.state.build?.out?.slice(-800) }) },
                { id: 'S-test-frameworks.1/listed', check: async ctx => { const texts = await rowTexts(ctx); return { ok: ['MSTestMtp', 'MSTestVsTest', 'TUnitTests'].every(n => texts.some(x => x.startsWith(n))), detail: json(texts) }; } },
            ],
        },
        {
            id: 'S-test-frameworks.2', title: 'A framework whose runtime is missing: its item says so, not dotnet\'s output', budget: 600,
            tour: {
                do: 'Add net9.0 to MSTestMtp\'s TargetFrameworks (from outside VS Code); click **Refresh Tests**.',
                expect: 'MSTestMtp (net9.0) comes as "not built yet"; after the refresh it says "net9.0: the .NET 9.0 runtime is not installed".',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const original = readFileSync(ctx.at(MTP), 'utf8');
                if (net9Missing()) {
                    ctx.state.item = 'MSTestMtp (net9.0)';
                    ctx.state.expected = 'net9.0: the .NET 9.0 runtime is not installed';
                    writeFileSync(ctx.at(MTP), original.replace(`<TargetFramework>${tfm()}</TargetFramework>`, `<TargetFrameworks>${tfm()};net9.0</TargetFrameworks>`));
                    ctx.state.notBuilt = await ctx.waitFor(async () => (await rowTexts(ctx)).some(t => t.startsWith(ctx.state.item) && t.includes('not built yet')), 90);
                    await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                } else {
                    ctx.note('the .NET 9 runtime is installed here: the built MSTestMtp asks for .NET 99.0');
                    ctx.state.item = 'MSTestMtp';
                    ctx.state.expected = 'net99.0: the .NET 99.0 runtime is not installed';
                    ctx.state.notBuilt = true;
                    const output = ctx.at('MSTestMtp', 'bin', 'Debug', tfm());
                    const config = join(output, 'MSTestMtp.runtimeconfig.json');
                    writeFileSync(config, readFileSync(config, 'utf8').replace(new RegExp(`"version":\\s*"${tfm().replace(/^net(\d+)\..*$/, '$1')}\\.[^"]*"`), '"version": "99.0.0"'));
                    const later = new Date(Date.now() + 5000);
                    utimesSync(join(output, 'MSTestMtp.dll'), later, later);
                    writeFileSync(ctx.at(MTP), `${original}\n`);
                }
                ctx.state.shown = await ctx.waitFor(async () => (await rowTexts(ctx)).some(t => t.includes(ctx.state.expected)), 300, 1000);
                // as the docs show it: the item at the top with the focus, the built framework opened down to its first test
                await collapseTests(ctx);
                await expandTests(ctx, [...ctx.state.item === 'MSTestMtp' ? [] : [`MSTestMtp (${tfm()})`], 'MSTestMtp', 'CalculatorTests']);
                // the item selected, as the docs show it (in the .NET 99 case it is the project's own row, open: a click would close it)
                if (ctx.state.item !== 'MSTestMtp') await (await testRow(ctx, ctx.state.item)).click();
                await ctx.pose({ sidebarWidth: 559, panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 900);
            },
            expect: [
                { id: 'S-test-frameworks.2/not-built-yet', check: async ctx => ({ ok: ctx.state.notBuilt, detail: json(await rowTexts(ctx)) }) },
                { id: 'S-test-frameworks.2/runtime-missing', check: async ctx => ({ ok: ctx.state.shown, detail: json(await rowTexts(ctx)) }) },
                { id: 'S-test-frameworks.2/not-dotnets-text', check: async ctx => ({ ok: !(await rowTexts(ctx)).some(t => t.includes('You must install or update .NET')), detail: json(await rowTexts(ctx)) }) },
            ],
            capture: {
                file: 'docs/images/tests-missing-runtime.png', box: { x: 48, y: 35, width: 559, height: 200 },
                shows: async ctx => [{ name: 'the item that says its runtime is missing', locator: rows(ctx).filter({ hasText: ctx.state.expected }).first() }],
            },
        },
    ],
};
