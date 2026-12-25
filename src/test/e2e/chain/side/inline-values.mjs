// Side tour S-inline-values (check-inline-values.mjs): variable values in the editor while debugging C# (our inline values provider,
// src/services/debug/inlineValues) and the hint after a new .editorconfig (src/services/code/editorConfigHint.ts), on the refactorings
// fixture with Zoo.App made a console app. One C# extension per run, as the old check: Microsoft's where VS Code is Microsoft's
// (CODE_EXECUTABLE, CI), the Open VSX one otherwise (Code - OSS: netcoredbg).
// - with the default settings (debug.inlineValues "auto", shinobi.debug.inlineValues on) the debugger stopped at count++ shows
//   `count = 41`, `name = "zebra"` and the parameter `args` in the editor, `count = 42` after a step (F10), each value once;
// - debug.inlineValues "on" shows them once, not twice; "off" shows nothing; shinobi.debug.inlineValues off gives back the extension's own
//   behaviour (nothing on "auto");
// - an .editorconfig written while the solution is open brings the hint "Configure severity in Ctrl+. works again after the C# language
//   server restarts." once per window; its Restart Language Server button restarts the C# language server.
import { writeFileSync } from 'node:fs';
import { json, recorded } from '../steps-lib.mjs';
import { runOutside } from '../helpers/p8.mjs';

const R = () => import('../../lib-refactor.mjs');
const which = process.env.CODE_EXECUTABLE ? 'ms' : 'open-vsx';
const CSPROJ = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="..\\Zoo.Core\\Zoo.Core.csproj" />
  </ItemGroup>
</Project>
`;
const PROGRAM = `namespace Zoo.App;

public static class Program
{
    public static void Main(string[] args)
    {
        var count = 41;
        var name = "zebra";
        count++;
        Console.WriteLine($"{name} {count} {args.Length}");
        Console.WriteLine("done");
    }
}
`;
const LAUNCH = JSON.stringify({
    version: '0.2.0',
    configurations: [{
        name: 'Inline', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/Zoo.App/bin/Debug/net10.0/Zoo.App.dll',
        cwd: '${workspaceFolder}/Zoo.App', console: 'internalConsole', stopAtEntry: false,
    }],
}, null, 2);

/** The inline values VS Code shows, one entry per line: "count = 41, name = "zebra"" */
const inline = async ctx => (await ctx.win.locator('.monaco-editor .debug-inline-value').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
/** The single values of all lines (a line's values are joined by ", ") */
const values = lines => lines.flatMap(line => line.split(/,\s(?=[A-Za-z_]\w* = )/));
const duplicates = lines => lines.filter(line => { const parts = values([line]); return new Set(parts).size !== parts.length; });

/** One debug session with these workspace settings: the inline values at the breakpoint and after a step (F10) */
async function session(ctx, label, settings) {
    const { win, L } = ctx;
    writeFileSync(ctx.at('.vscode/settings.json'), JSON.stringify(settings, null, 2));
    await win.waitForTimeout(2000); // deliberate: VS Code reads the changed settings file (nothing on the screen to wait for)
    await L.runCommand(win, 'Debug: Select and Start Debugging');
    await L.pickQuick(win, /^Inline/);
    const continueButton = win.locator('.debug-toolbar .codicon-debug-continue');
    const paused = await ctx.waitFor(async () => await continueButton.isVisible().catch(() => false) && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0, 120);
    ctx.record('the-debugger-stops-at-count', paused, label);
    if (!paused) return { atBreakpoint: [], afterStep: [] };
    // the values come a moment after the stop (the provider asks the debugger): read once they settled
    await win.waitForTimeout(3000); // deliberate: what must NOT show (off) has nothing to wait for; the values settle in this time
    const atBreakpoint = await inline(ctx);
    await win.keyboard.press('F10');
    await win.waitForTimeout(3000); // deliberate: as above, after the step
    const afterStep = await inline(ctx);
    await L.runCommand(win, 'Debug: Stop');
    await ctx.waitFor(async () => !await win.locator('.debug-toolbar').isVisible().catch(() => false), 15);
    return { atBreakpoint, afterStep };
}

export default {
    id: 'S-inline-values', title: `Inline values while debugging (${which === 'ms' ? "Microsoft's C# extension" : 'the Open VSX C# extension'})`,
    from: 'fixture:refactorings',
    fixture: { files: { 'Zoo.App/Zoo.App.csproj': CSPROJ, 'Zoo.App/Program.cs': PROGRAM, '.vscode/launch.json': LAUNCH } },
    leaves: 'the refactorings fixture with Zoo.App a console app, an .editorconfig at the top and in Zoo.App',
    launch: which === 'open-vsx' ? { csharp: 'open-vsx', args: ['--password-store=basic'] } : { csharp: true, microsoftOnly: true, args: ['--password-store=basic'] },
    steps: [
        {
            id: 'S-inline-values.1', title: 'Zoo.App built; the C# language server loaded the solution; a breakpoint on count++', budget: 420,
            tour: { do: 'Build **Zoo.App**; open **Program.cs**, **F9** on `count++;`.', expect: 'The C# server loaded the solution; the breakpoint is set.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const r = await R();
                const build = await runOutside('dotnet', ['build', 'Zoo.App/Zoo.App.csproj', '-nologo', '-v', 'q'], { cwd: ctx.ws.folder, seconds: 300 });
                if (build.code !== 0) throw new Error(`dotnet build failed: ${build.out.slice(-1000)}`);
                ctx.record('the-c-language-server-loaded-the', await r.waitForCSharp(ctx.ws, win, 300), which);
                await L.runCommand(win, 'View: Close All Editors');
                await r.cursorAt(win, ctx.ws, 'Zoo.App/Program.cs', 'count++;', 0);
                await win.keyboard.press('F9');
                await win.locator('.monaco-editor .codicon-debug-breakpoint').first().waitFor({ timeout: 5000 }).catch(() => {});
            },
            expect: recorded(['the-c-language-server-loaded-the']),
        },
        {
            id: 'S-inline-values.2', title: 'The values in the editor: by default, with debug.inlineValues on and off, and with shinobi.debug.inlineValues off', budget: 900,
            tour: {
                do: '**Debug: Select and Start Debugging** > **Inline**, four times: with the default settings, `debug.inlineValues` on, off, and `shinobi.debug.inlineValues` off; **F10** at the stop.',
                expect: 'By default count = 41, name = "zebra" and args at the stop, count = 42 after F10, each once; on: once, not twice; off: nothing; ours off: nothing.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const byDefault = await session(ctx, 'defaults', {});
                const at = values(byDefault.atBreakpoint);
                ctx.record('defaults-count-41-and-name-zebra', at.includes('count = 41') && at.includes('name = "zebra"'), json(byDefault));
                ctx.record('defaults-the-parameter-args-is-shown', at.some(v => v.startsWith('args = ')), json(byDefault));
                ctx.record('defaults-count-42-after-the-step', values(byDefault.afterStep).includes('count = 42'), json(byDefault));
                ctx.record('defaults-no-value-twice-on-a', duplicates([...byDefault.atBreakpoint, ...byDefault.afterStep]).length === 0, json(byDefault));

                const on = await session(ctx, 'debug.inlineValues on', { 'debug.inlineValues': 'on' });
                ctx.record('on-count-42-after-the-step', values(on.afterStep).includes('count = 42'), json(on));
                ctx.record('on-no-value-twice-on-a', duplicates([...on.atBreakpoint, ...on.afterStep]).length === 0, json(on));

                const off = await session(ctx, 'debug.inlineValues off', { 'debug.inlineValues': 'off' });
                ctx.record('debug-inlinevalues-off-nothing', off.atBreakpoint.length === 0 && off.afterStep.length === 0, json(off));

                const ours = await session(ctx, 'shinobi.debug.inlineValues off', { 'shinobi.debug.inlineValues': false });
                ctx.record('shinobi-debug-inlinevalues-off-the-extension', ours.atBreakpoint.length === 0 && ours.afterStep.length === 0, json(ours));
                writeFileSync(ctx.at('.vscode/settings.json'), '{}');
            },
            expect: recorded(['the-debugger-stops-at-count', 'defaults-count-41-and-name-zebra', 'defaults-the-parameter-args-is-shown', 'defaults-count-42-after-the-step',
                'defaults-no-value-twice-on-a', 'on-count-42-after-the-step', 'on-no-value-twice-on-a', 'debug-inlinevalues-off-nothing', 'shinobi-debug-inlinevalues-off-the-extension']),
        },
        {
            id: 'S-inline-values.3', title: 'A new .editorconfig brings the hint once per window; Restart Language Server restarts the C# server', budget: 300,
            tour: {
                do: 'Write an **.editorconfig** next to the solution; click **Restart Language Server**; write another in Zoo.App.',
                expect: '"Configure severity in Ctrl+. works again after the C# language server restarts." with Restart Language Server, which loads the solution again; the second file brings no hint.',
                doc: 'docs/code-analysis.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const r = await R();
                const hint = /Configure severity in Ctrl\+\. works again after the C# language server restarts/;
                const loads = () => (r.logText(ctx.ws, 'C#').match(/Completed \(re\)load/g) ?? []).length;
                writeFileSync(ctx.at('.editorconfig'), 'root = true\n\n[*.cs]\nindent_style = space\n');
                const toast = await L.waitForToast(win, hint, 30);
                ctx.record('a-new-editorconfig-brings-the-hint', !!toast, json(await L.toasts(win)));
                if (!toast) throw new Error('no hint');
                const before = loads();
                await toast.getByRole('button', { name: 'Restart Language Server', exact: true }).click();
                ctx.record('restart-language-server-restarts-the-c', await ctx.waitFor(() => loads() > before, 180, 1000), `${before} loads before, ${loads()} after`);
                writeFileSync(ctx.at('Zoo.App/.editorconfig'), '[*.cs]\nindent_size = 4\n');
                ctx.record('the-hint-comes-once-per-window', !await L.waitForToast(win, hint, 8), json(await L.toasts(win)));
            },
            expect: recorded(['a-new-editorconfig-brings-the-hint', 'restart-language-server-restarts-the-c', 'the-hint-comes-once-per-window']),
        },
    ],
};
