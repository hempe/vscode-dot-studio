// Probe (not a check): with BOTH C# extensions installed (ms-dotnettools.csharp with vsdbg, muhammad-sammy.csharp with netcoredbg),
// which one serves `coreclr`, and is that stable across restarts? Per start of VS Code (same profile, PROBE_STARTS times):
// - which C# extension the extension host activated, and the activation errors (exthost.log)
// - F5 on the Solution Explorer's startup project: which debugger process runs under this VS Code (vsdbg / netcoredbg), whether the
//   breakpoint stops, whether the launch profile's environment and arguments reached the app, where its output went
// - Ctrl+F5 (Debug: Run Without Debugging): the same, and whether it stopped at the breakpoint (it must not)
// - the notifications on screen
// Found 2026-12-25 (ms-dotnettools.csharp 11.10.7, muhammad-sammy.csharp 11.10.5, Microsoft's VS Code 1.151.1, Code - OSS 1.138):
// - the C# extension that ACTIVATES FIRST serves coreclr (the other's activation logs "command 'csharp.listProcess' already exists");
//   through the API both then look the same: isActive true and exports with the same keys (probe-both-csharp-ext), so an extension
//   cannot ask which debugger will run
// - which one starts first is a race and changes between starts: onLanguage:csharp (a .cs editor restored) starts Microsoft's first;
//   workspaceContains started the Open VSX one first on a cold start; our extension's startCSharpExtension() ('api', root cause
//   shinobi.dotnet-studio) asked for Microsoft's first and so made it win in most starts, in Code - OSS too
// - Microsoft's VS Code, Open VSX won (1 of 7 starts): F5 ran netcoredbg, the breakpoint hit, but the launch profile's environment and
//   arguments were missing (PROBE_ENV null, args []) and the output went to the Debug Console: our netcoredbg handling
//   (debuggerIsNetcoredbg) is off whenever Microsoft's is installed
// - Code - OSS, Microsoft's won (every start): F5 and Ctrl+F5 start nothing; the Debug Console says "Unable to start debugging. .NET
//   Debugging is supported only in Microsoft versions of VS Code"; no notification
// - no message of ours says that both are installed
// With fix/1.9-both-csharp (55cb0d61: the C# extension for the editor started first, netcoredbg handling when the Open VSX one is the
// one for the editor, a warning): Code - OSS 3 starts with a .cs editor restored: netcoredbg ran F5 in 2 (launch profile applied),
// Microsoft's won once (onLanguage:csharp starts both before us; F5 dead, Ctrl+F5 ran through our run adapter); Microsoft's VS Code 3
// starts: vsdbg every time; the warning showed in both editors naming the one to keep
// Run in its own Xvfb display, e.g.
//   unset WAYLAND_DISPLAY; DISPLAY=:85 CODE_EXECUTABLE=.../code PW_MS_EXTENSIONS=<folder with ms-dotnettools.csharp-*> node probe-both-csharp.mjs
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot, launch, openSolutionExplorer, settle, runCommand, contextMenu, menuLabels, expandPath, editorTabs, toasts } from './lib.mjs';

const STARTS = Number(process.env.PROBE_STARTS ?? 3);
const PROGRAM = `using System.Text.Json;
File.WriteAllText("started.json", JsonSerializer.Serialize(new {
    pid = Environment.ProcessId,
    probeEnv = Environment.GetEnvironmentVariable("PROBE_ENV"),
    args,
    outputRedirected = Console.IsOutputRedirected,
}));
Console.WriteLine("PROBE-MARKER");
var counter = 0;
while (true)
{
    counter++; // breakpoint
    Thread.Sleep(300);
}
`;
const BREAKPOINT_LINE = PROGRAM.split('\n').findIndex(line => line.includes('// breakpoint')) + 1;

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-both-'));
const folder = join(work, 'Hello');
const project = join(folder, 'Hello');
mkdirSync(join(project, 'Properties'), { recursive: true });
writeFileSync(join(folder, 'Demo.slnx'), '<Solution>\n  <Project Path="Hello/Hello.csproj" />\n</Solution>\n');
writeFileSync(join(project, 'Hello.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
writeFileSync(join(project, 'Program.cs'), PROGRAM);
writeFileSync(join(project, 'Properties/launchSettings.json'), JSON.stringify({ profiles: { Hello: { commandName: 'Project', commandLineArgs: 'probe-arg', environmentVariables: { PROBE_ENV: 'from-profile' } } } }, null, 2));
execSync('dotnet restore Demo.slnx', { cwd: folder, stdio: 'ignore' });

const startedInfo = () => { try { return JSON.parse(readFileSync(join(project, 'started.json'), 'utf8')); } catch { return undefined; } };
/** The processes under `root` whose command line names vsdbg or netcoredbg */
const debuggersUnder = root => {
    const parent = new Map();
    const cmd = new Map();
    for (const name of readdirSync('/proc').filter(n => /^\d+$/.test(n))) {
        try {
            parent.set(Number(name), Number(readFileSync(`/proc/${name}/status`, 'utf8').match(/^PPid:\s*(\d+)/m)[1]));
            cmd.set(Number(name), readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').join(' ').trim());
        } catch { /* gone */ }
    }
    const under = pid => { for (let p = pid, i = 0; p && i < 30; p = parent.get(p), i++) if (p === root) return true; return false; };
    return [...cmd].filter(([pid, c]) => /vsdbg|netcoredbg/.test(c) && under(pid)).map(([pid, c]) => `${pid} ${c.slice(0, 200)}`);
};
const exthostLog = () => {
    const logs = join(work, 'profile', 'logs');
    if (!existsSync(logs)) return '';
    const latest = readdirSync(logs).sort().pop();
    const file = join(logs, latest, 'window1', 'exthost', 'exthost.log');
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
};

for (let start = 1; start <= STARTS; start++) {
    console.log(`\n=== start ${start} (${process.env.CODE_EXECUTABLE ? 'CODE_EXECUTABLE' : 'Code - OSS'}) ===`);
    const { app, win } = await launch({ work, folder }, { csharp: true, args: ['--password-store=basic', `--extensionDevelopmentPath=${join(import.meta.dirname, 'probe-both-csharp-ext')}`] });
    const root = app.process().pid;
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    const pausedLine = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count();
    const toolbar = win.locator('.debug-toolbar');
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        if (start === 1) {
            await expandPath(win, tree, ['Demo']);
            let labels = [];
            for (let i = 0; i < 20 && !(labels = await menuLabels(win, tree, 'Hello')).includes('Set as Startup Project'); i++) await win.waitForTimeout(2000);
            await contextMenu(win, tree, 'Hello', ['Set as Startup Project']);
            await waitFor(() => existsSync(join(folder, '.vscode/launch.json')) && /launchSettingsProfile/.test(readFileSync(join(folder, '.vscode/launch.json'), 'utf8')), 60);
            console.log(`launch.json:\n${readFileSync(join(folder, '.vscode/launch.json'), 'utf8')}`);
        }
        for (let i = 0; i < 3 && !(await editorTabs(win)).includes('Program.cs'); i++) {
            await win.locator('.part.editor').first().click({ position: { x: 200, y: 200 } }).catch(() => {});
            await win.keyboard.press('Control+p');
            await win.keyboard.type('Program.cs');
            await win.waitForTimeout(1200);
            await win.keyboard.press('Enter');
            await win.waitForTimeout(2000);
        }
        const editor = win.locator('.editor-group-container.active .monaco-editor').first();
        const glyphs = () => editor.locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
        if (await glyphs() === 0) {
            await win.keyboard.press('Control+g');
            await win.keyboard.type(String(BREAKPOINT_LINE));
            await win.keyboard.press('Enter');
            await win.waitForTimeout(500);
            await editor.locator('.view-lines').first().focus().catch(() => {});
            await win.keyboard.press('F9');
        }
        console.log(`breakpoint set: ${await waitFor(async () => await glyphs() > 0, 5)}`);

        for (const [label, command] of [['F5', 'Debug: Start Debugging'], ['Ctrl+F5', 'Debug: Run Without Debugging']]) {
            rmSync(join(project, 'started.json'), { force: true });
            await runCommand(win, command);
            const ran = await waitFor(async () => startedInfo() !== undefined, 90);
            if (!ran) {
                if (process.env.PROBE_SHOTS) await win.screenshot({ path: join(process.env.PROBE_SHOTS, `start${start}-${label}.png`) }).catch(() => {});
                if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
                await win.waitForTimeout(1000);
                console.log(`${label}: Debug Console ${JSON.stringify((await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).slice(-15))}`);
                console.log(`${label}: dialogs ${JSON.stringify(await win.locator('.monaco-dialog-box').allInnerTexts().catch(() => []))}`);
            }
            const debuggers = debuggersUnder(root);
            const stopped = ran && await waitFor(async () => await pausedLine() > 0, label === 'F5' ? 30 : 8);
            console.log(`${label}: app started ${ran} ${JSON.stringify(startedInfo())}`);
            console.log(`${label}: debugger processes under VS Code: ${debuggers.length ? debuggers.join(' | ') : 'none'}`);
            console.log(`${label}: stopped at the breakpoint: ${stopped}`);
            console.log(`${label}: notifications ${JSON.stringify(await toasts(win))}`);
            await runCommand(win, 'Debug: Stop');
            await waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
            const pid = startedInfo()?.pid;
            if (pid) { try { process.kill(pid); } catch { /* ended */ } }
        }
        const log = exthostLog();
        const lines = log.split('\n').filter(l => /csharp|coreclr|DebugAdapter|already exists/i.test(l) && /activat|fail|error|already|register/i.test(l));
        const stateFile = join(work, 'probe-state.jsonl');
        console.log(`probe-state.jsonl:\n  ${(existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : '').trim().split('\n').join('\n  ')}`);
        rmSync(stateFile, { force: true });
        console.log(`exthost.log (C# lines):\n  ${lines.map(l => l.slice(0, 300)).join('\n  ')}`);
    } catch (error) {
        console.log(`ERROR ${error?.stack ?? error}`);
    } finally {
        // PROBE_CLOSE_EDITORS=1: no C# file open at the next start (the C# extensions then start by workspaceContains, not onLanguage:csharp)
        if (process.env.PROBE_CLOSE_EDITORS === '1') await runCommand(win, 'View: Close All Editors').catch(() => {});
        await win.waitForTimeout(1000);
        await app.close().catch(() => {});
    }
}
console.log(`\nwork folder: ${work}`);
