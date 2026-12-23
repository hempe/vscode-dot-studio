// Probe (not a check, not in CI), for docs/error-list.md and docs/run-and-debug.md: with a C# extension,
// - Roslyn's "Configure severity" code actions: Ctrl+. on a compiler warning (CS0219) and on an unnecessary using (IDE0005) lists them,
//   and picking "Error" writes `dotnet_diagnostic.<id>.severity = error` into an .editorconfig;
// - inline values while debugging (variable values shown in the editor at the stopped line): with `debug.inlineValues` on "auto"
//   (VS Code's default: only when the language has an inline values provider) and on "on" (VS Code's own guess from the variables).
// Which C# extension: PROBE_CSHARP=open-vsx (muhammad-sammy.csharp from ~/.vscode-oss, Code - OSS) or PROBE_CSHARP=ms with MS_EXTENSIONS
// (a folder holding ms-dotnettools.csharp and ms-dotnettools.vscode-dotnet-runtime) and CODE_EXECUTABLE (Microsoft's VS Code: its
// debugger runs only there; MS_EXTENSIONS may also hold the Open VSX extension, to run it in Microsoft's VS Code). Run it in its own Xvfb display, e.g.
//   unset WAYLAND_DISPLAY; xvfb-run -n 92 -s '-screen 0 1600x1000x24' node probe-severity-inline-values.mjs
// Variants for the Configure severity known issue (docs/code-analysis.md): IDE_FIRST=1 (IDE0005 before CS0219), CLOSE_EDITORS=1,
// PRE_EDITORCONFIG=1 (an .editorconfig before the solution opens: every Configure works), MIDSESSION_EDITORCONFIG=1 (one written after
// the load: Configure fails, "Failed to make an edit for completion"), RESTART_AFTER=1 (.NET: Restart Language Server after it: works).
// Found 2026-12-17: Configure severity works with both C# extensions; inline values show with debug.inlineValues "on" with the Open VSX
// extension (also in Microsoft's VS Code), with Microsoft's extension never.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { launch, check, part, runCommand, quickItems, pickQuick, editorTabs } from './lib.mjs';
import { prepareRefactorings, logText, waitForCSharp, cursorAt, codeActions, actionItems } from './lib-refactor.mjs';

const which = process.env.PROBE_CSHARP ?? 'open-vsx';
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
    public static void Main()
    {
        var count = 41;
        var name = "zebra";
        count++;
        Console.WriteLine($"{name} {count}");
        Console.WriteLine("done");
    }
}
`;
const severity = `using System.Text;

namespace Zoo.App;

public class Severity
{
    public void Method()
    {
        int unused = 1;
    }
}
`;
const launchJson = {
    version: '0.2.0',
    configurations: [{
        name: 'Probe', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/Zoo.App/bin/Debug/net8.0/Zoo.App.dll',
        cwd: '${workspaceFolder}/Zoo.App', console: 'internalConsole', stopAtEntry: false,
    }],
};
const ws = prepareRefactorings({}, {
    'Zoo.App/Zoo.App.csproj': csproj, 'Zoo.App/Program.cs': program, 'Zoo.App/Severity.cs': severity,
    '.vscode/launch.json': JSON.stringify(launchJson, null, 2),
    ...(process.env.PRE_EDITORCONFIG ? { '.editorconfig': 'root = true\n\n[*.cs]\nindent_style = space\n' } : {}),
});
execFileSync('dotnet', ['build', 'Zoo.App/Zoo.App.csproj', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });

let options;
if (which === 'ms') {
    const extensions = join(ws.work, 'extensions');
    mkdirSync(extensions, { recursive: true });
    for (const entry of readdirSync(process.env.MS_EXTENSIONS)) if (!entry.endsWith('.json')) symlinkSync(join(process.env.MS_EXTENSIONS, entry), join(extensions, entry));
    console.log(`extensions: ${readdirSync(extensions).join(', ')}`);
    options = { args: ['--password-store=basic'] };
} else {
    options = { csharp: 'open-vsx', args: ['--password-store=basic'] };
}
const { app, win } = await launch(ws, options);

const editorConfigs = () => {
    const out = {};
    const walk = dir => {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) { if (!['bin', 'obj', '.vscode'].includes(entry)) walk(full); }
            else if (entry === '.editorconfig') out[relative(ws.folder, full) || '.editorconfig'] = readFileSync(full, 'utf8');
        }
    };
    walk(ws.folder);
    return out;
};

/** Picks a Ctrl+. entry and follows nested choices (quick picks) to `last`; returns what each step offered */
async function configure(entry, last) {
    const steps = [];
    const items = await codeActions(win, entry, 10);
    steps.push({ menu: items });
    const row = win.locator('.action-widget .monaco-list-row').filter({ hasText: entry }).first();
    if (!await row.count()) { await win.keyboard.press('Escape'); return steps; }
    await row.hover();
    await win.waitForTimeout(300);
    await row.dispatchEvent('click');
    for (let level = 0; level < 3; level++) {
        await win.waitForTimeout(1500);
        const picks = await quickItems(win).catch(() => []);
        // a nested menu in the editor's own action widget (VS Code's submenus of code actions)
        const nested = await actionItems(win);
        if (picks.length) {
            steps.push({ quickPick: picks });
            const target = picks.find(p => last.test(p)) ?? picks.find(p => /severity|configure/i.test(p));
            if (!target) break;
            await pickQuick(win, new RegExp(`^${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
        } else if (nested.length) {
            steps.push({ nested });
            const target = nested.find(p => last.test(p));
            if (!target) break;
            await win.locator('.action-widget .monaco-list-row').filter({ hasText: target }).first().dispatchEvent('click');
        } else break;
    }
    await win.keyboard.press('Escape');
    return steps;
}

try {
    check(`${which}: the C# language server loaded the solution`, await waitForCSharp(ws, win, 300));

    await part('configure severity', async () => {
        if (process.env.MIDSESSION_EDITORCONFIG) { writeFileSync(join(ws.folder, '.editorconfig'), 'root = true\n\n[*.cs]\nindent_style = space\n'); await win.waitForTimeout(5000); }
        if (process.env.RESTART_AFTER) {
            const loads = () => (logText(ws, 'C#').match(/Completed \(re\)load/g) ?? []).length;
            const before = loads();
            await runCommand(win, '.NET: Restart Language Server');
            let reloaded = false;
            for (let i = 0; i < 180 && !reloaded; i++) { reloaded = loads() > before; if (!reloaded) await win.waitForTimeout(1000); }
            check(`${which}: the language server restarted and reloaded`, reloaded, `${before} loads before`);
            await win.waitForTimeout(5000);
        }
        const cases = [['CS0219', 'int unused = 1;', 5, 'CS0219'], ['IDE0005', 'using System.Text;', 7, 'IDE0005']];
        if (process.env.IDE_FIRST) cases.reverse();
        for (const [label, needle, offset, id] of cases) {
            if (process.env.CLOSE_EDITORS) await runCommand(win, 'View: Close All Editors');
            await cursorAt(win, ws, 'Zoo.App/Severity.cs', needle, offset);
            const listed = await codeActions(win, /configure|severity|suppress/i, 8);
            console.log(`      ${label} Ctrl+.: ${JSON.stringify(listed)}`);
            await win.keyboard.press('Escape');
            const entry = listed.find(item => /configure/i.test(item) && item.includes(id)) ?? listed.find(item => /configure|suppress/i.test(item));
            check(`${which}: ${label}: Ctrl+. lists a configure/suppress entry`, !!entry, JSON.stringify(listed));
            if (!entry) continue;
            const before = JSON.stringify(editorConfigs());
            const steps = await configure(new RegExp(entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), /^Error$|error/i);
            console.log(`      ${label} steps: ${JSON.stringify(steps)}`);
            await win.waitForTimeout(3000);
            console.log(`      ${label} editors: ${JSON.stringify(await editorTabs(win))}`);
            await win.screenshot({ path: `/tmp/aa3-severity-${which}-${label}.png` });
            await win.keyboard.press('Control+s').catch(() => {});
            await runCommand(win, 'File: Save All').catch(() => {});
            // until the entry is written (an .editorconfig can show up empty first)
            const written = () => Object.values(editorConfigs()).some(t => t.toLowerCase().includes(`dotnet_diagnostic.${id.toLowerCase()}.severity`));
            for (let i = 0; i < 40 && !written(); i++) await win.waitForTimeout(250);
            const after = editorConfigs();
            console.log(`      ${label} .editorconfig: ${JSON.stringify(after)}`);
            check(`${which}: ${label}: an .editorconfig got dotnet_diagnostic.${id}.severity`, JSON.stringify(after) !== before && Object.values(after).some(t => t.toLowerCase().includes(`dotnet_diagnostic.${id.toLowerCase()}.severity`)), JSON.stringify(after));
        }
    });

    await part('inline values', async () => {
        await runCommand(win, 'View: Close All Editors');
        // the breakpoint on count++ (line 9)
        await cursorAt(win, ws, 'Zoo.App/Program.cs', 'count++;', 0);
        await win.keyboard.press('F9');
        await win.waitForTimeout(800);
        const continueButton = win.locator('.debug-toolbar .codicon-debug-continue');
        const inline = async () => (await win.locator('.monaco-editor .debug-inline-value').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
        /** One debug session with the setting: the inline values at the breakpoint and after a step (F10) */
        const session = async value => {
            writeFileSync(join(ws.folder, '.vscode/settings.json'), JSON.stringify({ 'debug.inlineValues': value }, null, 2));
            await win.waitForTimeout(2000);
            await runCommand(win, 'Debug: Select and Start Debugging');
            await pickQuick(win, /^Probe/).catch(error => console.log(`      no Probe entry: ${error.message}`));
            let paused = false;
            for (let i = 0; i < 240 && !paused; i++) { paused = await continueButton.isVisible().catch(() => false) && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0; if (!paused) await win.waitForTimeout(500); }
            check(`${which}: ${value}: the debugger stops at count++`, paused);
            if (!paused) return undefined;
            await win.waitForTimeout(4000);
            const atBreakpoint = await inline();
            await win.screenshot({ path: `/tmp/aa3-inline-${which}-${value}.png` });
            await win.keyboard.press('F10');
            await win.waitForTimeout(4000);
            const afterStep = await inline();
            console.log(`      debug.inlineValues ${value}: at the breakpoint ${JSON.stringify(atBreakpoint)}, after F10 ${JSON.stringify(afterStep)}`);
            await runCommand(win, 'Debug: Stop');
            await win.waitForTimeout(3000);
            return { atBreakpoint, afterStep };
        };
        const auto = await session('auto');
        const on = await session('on');
        const off = await session('off');
        console.log(`      summary: ${JSON.stringify({ auto, on, off })}`);
        check(`${which}: on: count = 42 after the step`, !!on?.afterStep.some(t => /count = 42/.test(t)), JSON.stringify(on));
        check(`${which}: off: nothing`, !!off && off.atBreakpoint.length === 0 && off.afterStep.length === 0, JSON.stringify(off));
    });
} finally {
    await app.close();
}
