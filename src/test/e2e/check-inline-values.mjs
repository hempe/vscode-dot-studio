// Check: variable values in the editor while debugging C# (our inline values provider, src/services/debug/inlineValues) and the hint
// after a new .editorconfig (src/services/code/editorConfigHint.ts), with one C# extension per run:
//   CHECK_CSHARP=ms        Microsoft's (ms-dotnettools.csharp). Its debugger runs only in Microsoft's VS Code: CODE_EXECUTABLE. The extension
//                          comes from MS_EXTENSIONS (a folder holding ms-dotnettools.csharp and ms-dotnettools.vscode-dotnet-runtime) or,
//                          without it, from ~/.vscode/extensions (CI: ci-install-csharp.mjs)
//   CHECK_CSHARP=open-vsx  the Open VSX one (muhammad-sammy.csharp from ~/.vscode-oss, netcoredbg), in Code - OSS or CODE_EXECUTABLE
// Default: ms with CODE_EXECUTABLE set, open-vsx without. In its own Xvfb display, e.g.
//   unset WAYLAND_DISPLAY; xvfb-run -n 93 -s '-screen 0 1600x1000x24' node check-inline-values.mjs
// - with the default settings (debug.inlineValues "auto", shinobi.debug.inlineValues on) the debugger stopped at count++ shows
//   `count = 41`, `name = "zebra"` and the parameter `args` in the editor, `count = 42` after a step (F10), each value once;
//   (before, Microsoft's showed none: its debugger names variables with their type, `count [int]`, and VS Code's lookup by name fails);
// - debug.inlineValues "on" (VS Code's own guess, which a provider replaces; with netcoredbg it worked) shows them once, not twice;
// - debug.inlineValues "off" shows nothing; shinobi.debug.inlineValues off gives back the extension's own behaviour (nothing on "auto");
// - an .editorconfig written while the solution is open brings the hint "Configure severity in Ctrl+. works again after the C# language
//   server restarts." once per window; its Restart Language Server button restarts the C# language server (it loads the solution again).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, check, part, runCommand, pickQuick, waitForToast, toasts } from './lib.mjs';
import { prepareRefactorings, logText, waitForCSharp, cursorAt } from './lib-refactor.mjs';

const which = process.env.CHECK_CSHARP ?? (process.env.CODE_EXECUTABLE ? 'ms' : 'open-vsx');
const csproj = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net8.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="..\\Zoo.Core\\Zoo.Core.csproj" />
  </ItemGroup>
</Project>
`;
const program = `namespace Zoo.App;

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
const launchJson = {
    version: '0.2.0',
    configurations: [{
        name: 'Inline', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/Zoo.App/bin/Debug/net8.0/Zoo.App.dll',
        cwd: '${workspaceFolder}/Zoo.App', console: 'internalConsole', stopAtEntry: false,
    }],
};
const ws = prepareRefactorings({}, {
    'Zoo.App/Zoo.App.csproj': csproj, 'Zoo.App/Program.cs': program,
    '.vscode/launch.json': JSON.stringify(launchJson, null, 2),
});
execFileSync('dotnet', ['build', 'Zoo.App/Zoo.App.csproj', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });

// CI runs it with Microsoft's VS Code, so with Microsoft's extension; its workflow installs the extension a check names as `csharp: true`
// (only that one: with the Open VSX one installed too, csharp: true would load both)
let options = which === 'open-vsx' ? { csharp: which, args: ['--password-store=basic'] } : { csharp: true, args: ['--password-store=basic'] };
if (which === 'ms' && process.env.MS_EXTENSIONS) {
    const extensions = join(ws.work, 'extensions');
    mkdirSync(extensions, { recursive: true });
    for (const entry of readdirSync(process.env.MS_EXTENSIONS)) if (!entry.endsWith('.json')) symlinkSync(join(process.env.MS_EXTENSIONS, entry), join(extensions, entry));
    options = { args: ['--password-store=basic'] };
}
const { app, win } = await launch(ws, options);
console.log(`extensions: ${readdirSync(join(ws.work, 'extensions')).filter(n => !n.endsWith('.json')).join(', ')}`);

/** The inline values VS Code shows, one entry per line: "count = 41, name = "zebra"" */
const inline = async () => (await win.locator('.monaco-editor .debug-inline-value').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
/** The single values of all lines (a line's values are joined by ", ") */
const values = lines => lines.flatMap(line => line.split(/,\s(?=[A-Za-z_]\w* = )/));
const duplicates = lines => lines.filter(line => { const parts = values([line]); return new Set(parts).size !== parts.length; });

/** One debug session with these workspace settings: the inline values at the breakpoint and after a step (F10) */
async function session(label, settings) {
    writeFileSync(join(ws.folder, '.vscode/settings.json'), JSON.stringify(settings, null, 2));
    await win.waitForTimeout(2000);
    await runCommand(win, 'Debug: Select and Start Debugging');
    await pickQuick(win, /^Inline/);
    const continueButton = win.locator('.debug-toolbar .codicon-debug-continue');
    let paused = false;
    for (let i = 0; i < 240 && !paused; i++) {
        paused = await continueButton.isVisible().catch(() => false) && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0;
        if (!paused) await win.waitForTimeout(500); // deliberate: the pause of the polling loop above (up to 2 min for the debugger to stop)
    }
    check(`${which}: ${label}: the debugger stops at count++`, paused);
    if (!paused) return { atBreakpoint: [], afterStep: [] };
    await win.waitForTimeout(3000);
    const atBreakpoint = await inline();
    await win.screenshot({ path: `/tmp/pw-inline-${which}-${label.replace(/\W+/g, '-')}.png` });
    await win.keyboard.press('F10');
    await win.waitForTimeout(3000);
    const afterStep = await inline();
    console.log(`      ${label}: at the breakpoint ${JSON.stringify(atBreakpoint)}, after F10 ${JSON.stringify(afterStep)}`);
    await runCommand(win, 'Debug: Stop');
    await win.waitForTimeout(3000);
    return { atBreakpoint, afterStep };
}

try {
    check(`${which}: the C# language server loaded the solution`, await waitForCSharp(ws, win, 300));

    await part('inline values', async () => {
        await runCommand(win, 'View: Close All Editors');
        await cursorAt(win, ws, 'Zoo.App/Program.cs', 'count++;', 0);
        await win.keyboard.press('F9');
        await win.locator('.monaco-editor .codicon-debug-breakpoint').first().waitFor({ timeout: 5000 }).catch(() => {});

        const byDefault = await session('defaults', {});
        const at = values(byDefault.atBreakpoint);
        check(`${which}: defaults: count = 41 and name = "zebra" at the breakpoint`, at.includes('count = 41') && at.includes('name = "zebra"'), JSON.stringify(byDefault));
        check(`${which}: defaults: the parameter args is shown`, at.some(v => v.startsWith('args = ')), JSON.stringify(byDefault));
        check(`${which}: defaults: count = 42 after the step`, values(byDefault.afterStep).includes('count = 42'), JSON.stringify(byDefault));
        check(`${which}: defaults: no value twice on a line`, duplicates([...byDefault.atBreakpoint, ...byDefault.afterStep]).length === 0, JSON.stringify(byDefault));

        const on = await session('debug.inlineValues on', { 'debug.inlineValues': 'on' });
        check(`${which}: on: count = 42 after the step`, values(on.afterStep).includes('count = 42'), JSON.stringify(on));
        check(`${which}: on: no value twice on a line (ours replace VS Code's guess)`, duplicates([...on.atBreakpoint, ...on.afterStep]).length === 0, JSON.stringify(on));

        const off = await session('debug.inlineValues off', { 'debug.inlineValues': 'off' });
        check(`${which}: debug.inlineValues off: nothing`, off.atBreakpoint.length === 0 && off.afterStep.length === 0, JSON.stringify(off));

        const ours = await session('shinobi.debug.inlineValues off', { 'shinobi.debug.inlineValues': false });
        check(`${which}: shinobi.debug.inlineValues off: the extension's own behaviour (nothing on auto)`, ours.atBreakpoint.length === 0 && ours.afterStep.length === 0, JSON.stringify(ours));
        writeFileSync(join(ws.folder, '.vscode/settings.json'), '{}');
    });

    await part('editorconfig hint', async () => {
        const hint = /Configure severity in Ctrl\+\. works again after the C# language server restarts/;
        const loads = () => (logText(ws, 'C#').match(/Completed \(re\)load/g) ?? []).length;
        writeFileSync(join(ws.folder, '.editorconfig'), 'root = true\n\n[*.cs]\nindent_style = space\n');
        const toast = await waitForToast(win, hint, 30);
        check(`${which}: a new .editorconfig brings the hint`, !!toast, JSON.stringify(await toasts(win)));
        if (!toast) return;
        await win.screenshot({ path: `/tmp/pw-editorconfig-hint-${which}.png` });
        const before = loads();
        await toast.getByRole('button', { name: 'Restart Language Server', exact: true }).click();
        let reloaded = false;
        for (let i = 0; i < 180 && !reloaded; i++) { reloaded = loads() > before; if (!reloaded) await win.waitForTimeout(1000); }
        check(`${which}: Restart Language Server restarts the C# language server (it loads the solution again)`, reloaded, `${before} loads before, ${loads()} after`);
        writeFileSync(join(ws.folder, 'Zoo.App', '.editorconfig'), '[*.cs]\nindent_size = 4\n');
        check(`${which}: the hint comes once per window`, !await waitForToast(win, hint, 8), JSON.stringify(await toasts(win)));
    });
} finally {
    await app.close();
}
