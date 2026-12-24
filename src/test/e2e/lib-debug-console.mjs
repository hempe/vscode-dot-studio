// docs/run-and-debug.md, "Where the console goes" (GitHub issue #20, reported on Windows): F5 on a console project with the setting
// shinobi.debug.console. A small console app (Hello, net8.0 or PW_TFM's) writes started.json (its process id, whether its input and output are
// redirected, on Windows its console window and the processes attached to that console), prints a marker line and then loops; a
// breakpoint is set in the loop. Hello is made the startup project; every start must stop at the breakpoint (Variables: counter), and
// Stop must end the session and the app.
// With Microsoft's C# extension (vsdbg):
// - integratedTerminal (the default): launch.json's Startup configuration has "console": "integratedTerminal"; the marker shows in a
//   VS Code terminal, the app's output is not redirected
// - externalTerminal: changing the setting rewrites "console" in launch.json; the marker is in no VS Code terminal. On Windows vsdbg gives
//   the app a console window of its own: GetConsoleWindow is not 0, no shell is on that console (in the integrated terminal pwsh and vsdbg
//   share it), input is not redirected. On Linux VS Code starts terminal.external.linuxExec with vsdbg's launcher; here that is a script
//   that logs its call and runs the command (CI has no terminal emulator): it must be called
// - externalTerminal with Ctrl+F5, the project menu's Debug > Start New Instance and a startup profile (Demo.slnLaunch, Hello on Start):
//   on Linux the external terminal is started each time, the marker is in no VS Code terminal
// - internalConsole: the marker is in the Debug Console and Console.ReadLine gets no line (null, or it waits: the app writes readline.json when it returns)
// With the Open VSX C# extension (netcoredbg), which ignores "console": with every setting the marker is in the Debug Console and the
// app's input and output are redirected; on Linux no external terminal is started (also for Ctrl+F5, which the extension runs itself).
// Run by check-debug-console.mjs (Microsoft's) and check-debug-console-open-vsx.mjs (muhammad-sammy.csharp).
import { execFileSync, execSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot, launch, openSolutionExplorer, settle, check, part, runCommand, terminalText, screenshotFailure, contextMenu, menuLabels, expandPath, editorTabs, pickQuick, toasts, appFramework } from './lib.mjs';

// The app's framework: net8.0 (the oldest supported), PW_TFM's when set (frameworks.mjs)
const helloFramework = process.env.PW_TFM ? appFramework() : 'net8.0';

const PROGRAM = `using System.Runtime.InteropServices;
using System.Text.Json;

var info = new Dictionary<string, object?>
{
    ["pid"] = Environment.ProcessId,
    ["termProgram"] = Environment.GetEnvironmentVariable("TERM_PROGRAM"),
    ["outputRedirected"] = Console.IsOutputRedirected,
    ["inputRedirected"] = Console.IsInputRedirected,
};
if (OperatingSystem.IsWindows())
{
    info["consoleWindow"] = (long)Native.GetConsoleWindow();
    var ids = new uint[64];
    var count = Native.GetConsoleProcessList(ids, 64);
    info["consoleProcesses"] = ids.Take((int)count).Select(id => (long)id).ToArray();
}
Console.WriteLine("HELLO-CONSOLE-MARKER");
File.WriteAllText("started.json", JsonSerializer.Serialize(info));
// What Console.ReadLine gets when the input is redirected (the Debug Console has no input), on a thread of its own: it may wait
if (Console.IsInputRedirected)
{
    new Thread(() => File.WriteAllText("readline.json", JsonSerializer.Serialize(new { line = Console.ReadLine() }))) { IsBackground = true }.Start();
}
var counter = 0;
while (true)
{
    counter++; // breakpoint
    Thread.Sleep(300);
}

static class Native
{
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    [DllImport("kernel32.dll")] public static extern uint GetConsoleProcessList(uint[] list, uint count);
}
`;
const BREAKPOINT_LINE = PROGRAM.split('\n').findIndex(line => line.includes('// breakpoint')) + 1;

/** The Windows process table: pid -> { name, parent, commandLine } */
function windowsProcesses() {
    const json = execFileSync('powershell.exe', ['-NoProfile', '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return new Map(JSON.parse(json).map(p => [p.ProcessId, { name: p.Name, parent: p.ParentProcessId, commandLine: p.CommandLine ?? '' }]));
}
const ancestors = (table, pid) => {
    const chain = [];
    for (let p = table.get(pid), seen = 0; p && seen < 20; p = table.get(p.parent), seen++) chain.push(`${p.name}(${p.parent})`);
    return chain;
};
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Linux: a process's state, parent and tracer from /proc (a diagnostic) */
const procStatus = pid => {
    try {
        const status = readFileSync(`/proc/${pid}/status`, 'utf8');
        const field = name => status.match(new RegExp(`^${name}:\\s*(.*)$`, 'm'))?.[1]?.trim();
        const ppid = Number(field('PPid'));
        let parent = '';
        try { parent = readFileSync(`/proc/${ppid}/cmdline`, 'utf8').split('\0').join(' ').trim().slice(0, 160); } catch { /* gone */ }
        return `${pid}: State ${field('State')}, TracerPid ${field('TracerPid')}, PPid ${ppid} (${parent})`;
    } catch {
        return `${pid}: gone`;
    }
};
/**
 * What the debugger and the app are doing (Linux; a diagnostic for a failure): the app's state (t = stopped by the debugger), its
 * parent and tracer, and every vsdbg / netcoredbg process with its state (CI run 50547029995: after the stop at the breakpoint the
 * Variables view kept only "Locals", and after Stop the session had ended but the app still ran)
 */
const debuggerState = pid => {
    if (process.platform !== 'linux') return '(Linux only)';
    const debuggers = readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(name => {
        try {
            const cmd = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').join(' ').trim();
            return /vsdbg|netcoredbg/.test(cmd) && !/\bbash -c\b/.test(cmd) ? [`${procStatus(Number(name))} ${cmd.slice(0, 160)}`] : [];
        } catch { return []; }
    });
    return `app ${pid ? procStatus(pid) : '(no pid)'}; debuggers ${debuggers.length ? debuggers.join(' | ') : 'none'}`;
};

/** The check with the C# extension that `csharp` names for launch (true: the one installed, 'open-vsx': muhammad-sammy.csharp) */
export async function debugConsole(csharp) {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'Hello');
    const project = join(folder, 'Hello');
    mkdirSync(project, { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, 'Demo.slnx'), '<Solution>\n  <Project Path="Hello/Hello.csproj" />\n</Solution>\n');
    writeFileSync(join(project, 'Hello.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${helloFramework}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n`);
    writeFileSync(join(project, 'Program.cs'), PROGRAM);
    const setConsole = value => writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.console': value }, null, 2));
    setConsole('integratedTerminal');

    // Linux: the external terminal is a script that logs its arguments and runs the command VS Code gives it (`-e bash -c '<command>; ...'`)
    const terminalLog = join(work, 'external-terminal.log');
    const userSettings = {};
    if (process.platform === 'linux') {
        const script = join(work, 'fake-terminal.sh');
        writeFileSync(script, `#!/bin/sh\necho "$@" >> '${terminalLog}'\nshift\nexec "$@" < /dev/null\n`);
        chmodSync(script, 0o755);
        userSettings['terminal.external.linuxExec'] = script;
    }
    // PW_INLINE_VALUES=off runs with the extension's inline values provider off (it asks the debugger for the frame's variables at every
    // stop): to tell whether it plays a part when the debugger stops answering (CI run 50547029995)
    if (process.env.PW_INLINE_VALUES === 'off') {
        userSettings['shinobi.debug.inlineValues'] = false;
        console.log('      shinobi.debug.inlineValues: false (PW_INLINE_VALUES=off)');
    }
    execSync('dotnet restore Demo.slnx', { cwd: folder, stdio: 'ignore' });

    const { app, win } = await launch({ work, folder }, { csharp, userSettings, args: ['--password-store=basic'] });
    const started = [];
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    const launchConsole = () => {
        try {
            const text = readFileSync(join(folder, '.vscode/launch.json'), 'utf8');
            return text.match(/"name":\s*"Startup"[\s\S]*?"console":\s*"(\w+)"/)?.[1];
        } catch {
            return undefined;
        }
    };
    const toolbar = win.locator('.debug-toolbar');
    const pausedLine = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count();
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const breakpointGlyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    const variables = async () => (await win.locator('.debug-variables .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
    const startedInfo = () => { try { return JSON.parse(readFileSync(join(project, 'started.json'), 'utf8')); } catch { return undefined; } };
    /** Every terminal's text: each terminal tab in turn (the DOM renders the active one) */
    const allTerminalText = async () => {
        let text = await terminalText(win);
        const tabs = win.locator('.terminal-tabs-entry, .tabs-list .monaco-list-row');
        for (let i = 0; i < await tabs.count().catch(() => 0); i++) {
            await tabs.nth(i).click().catch(() => {});
            await win.waitForTimeout(300);
            text += `\n${await terminalText(win)}`;
        }
        return text;
    };

    // The Open VSX C# extension's debugger (netcoredbg) ignores `console`: the app's output is always in the Debug Console and it has no
    // input (found on CI 2026-12-17 with muhammad-sammy.csharp 11.10.5, Linux and Windows); Microsoft's (vsdbg) honours it
    const honoursConsole = csharp !== 'open-vsx';
    // A macOS runner does not let VS Code drive Terminal.app (run 51485170793: "Terminal got an error: AppleEvent timed out. (-1712)", the
    // modal then held up the next part); on a Mac with a person the first start asks for that permission once
    const noTerminalApp = process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true' && honoursConsole
        ? 'SKIP  externalTerminal on a macOS runner: VS Code may not drive Terminal.app there (Automation permission)' : '';
    /** The Debug Console's rows that contain the text (its filter keeps only those: the console draws only the rows in view) */
    const debugConsoleText = async filter => {
        if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
        const input = win.locator('.panel .viewpane-filter input').first();
        if (await input.isVisible().catch(() => false) && await input.inputValue().catch(() => '') !== filter) {
            await input.fill(filter);
            await win.waitForTimeout(500);
        }
        return (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).join('\n');
    };
    const inDebugConsole = async (mode, info) => {
        const shown = await waitFor(async () => (await debugConsoleText('HELLO-CONSOLE-MARKER')).includes('HELLO-CONSOLE-MARKER'), 20);
        check(`${mode} with netcoredbg: the app's output is in the Debug Console (netcoredbg ignores "console")`, shown, await debugConsoleText(''));
        check(`${mode} with netcoredbg: the app's input and output are redirected (no terminal)`, info.outputRedirected === true && info.inputRedirected === true, JSON.stringify(info));
    };

    /** F5 with the console `mode`: the app starts, the breakpoint stops it, Stop ends it; returns started.json */
    const startAndStop = async mode => {
        rmSync(join(project, 'started.json'), { force: true });
        await runCommand(win, 'Debug: Start Debugging');
        const ran = await waitFor(async () => startedInfo() !== undefined, 300);
        if (!ran) await screenshotFailure(win);
        const info = startedInfo();
        check(`${mode}: F5 starts the app (it wrote started.json)`, ran, (await allTerminalText()).slice(-1500));
        if (!info) return undefined;
        started.push(info.pid);
        console.log(`      ${mode}: started.json ${JSON.stringify(info)}`);
        if (process.platform === 'win32') {
            const table = windowsProcesses();
            console.log(`      ${mode}: the app's ancestors ${JSON.stringify(ancestors(table, info.pid))}`);
            console.log(`      ${mode}: the processes on its console ${JSON.stringify((info.consoleProcesses ?? []).map(pid => `${table.get(pid)?.name}(${pid}) <- ${ancestors(table, table.get(pid)?.parent).slice(0, 4).join(' <- ')}`))}`);
        }
        const stopped = await waitFor(async () => await pausedLine() > 0, 60);
        if (!stopped) await screenshotFailure(win);
        const line = Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
        check(`${mode}: the breakpoint binds and the debugger stops there (line ${BREAKPOINT_LINE})`, stopped && line === BREAKPOINT_LINE, `stopped ${stopped}, the editor at line ${line}`);
        if (stopped) {
            // The Locals scope can show collapsed (seen on CI): opened with a click
            await waitFor(async () => {
                const locals = win.locator('.debug-variables .monaco-list-row[aria-expanded="false"]').filter({ hasText: /^\s*Locals\s*$/ }).first();
                if (await locals.count()) await locals.click().catch(() => {});
                return (await variables()).some(v => v.startsWith('counter'));
            }, 20);
            const shown = (await variables()).some(v => v.startsWith('counter'));
            if (!shown) {
                await screenshotFailure(win);
                const rows = await win.locator('.debug-variables .monaco-list-row').evaluateAll(rows => rows.map(row => `${row.textContent.trim()} expanded=${row.getAttribute('aria-expanded')}`)).catch(() => []);
                console.log(`      ${mode}: the Variables view's rows ${JSON.stringify(rows)}; call stack ${JSON.stringify(await win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => []))}`);
                console.log(`      ${mode}: ${debuggerState(info.pid)}`);
            }
            check(`${mode}: the Variables view shows counter`, shown, JSON.stringify(await variables()));
        }
        return info;
    };
    const stop = async mode => {
        const info = startedInfo();
        await runCommand(win, 'Debug: Stop');
        const ended = await waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
        const gone = info ? await waitFor(async () => !alive(info.pid), 30) : false;
        if (info && !gone) {
            await screenshotFailure(win);
            console.log(`      ${mode}: after Stop ${debuggerState(info.pid)}; notifications ${JSON.stringify(await toasts(win))}`);
        }
        check(`${mode}: Stop ends the debug session and the app (process ${info?.pid})`, ended && (gone || !info), `session ended ${ended}, process gone ${gone}`);
    };

    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandPath(win, tree, ['Demo']);
        // The menu has Set as Startup Project once MSBuild says Hello is an executable
        let labels = [];
        for (let i = 0; i < 20 && !(labels = await menuLabels(win, tree, 'Hello')).includes('Set as Startup Project'); i++) await win.waitForTimeout(2000);
        if (labels.includes('Set as Startup Project')) await contextMenu(win, tree, 'Hello', ['Set as Startup Project']);
        else console.log(`      Hello's menu: ${JSON.stringify(labels)}`);
        check('the Startup configuration in launch.json has "console": "integratedTerminal"', await waitFor(async () => launchConsole() === 'integratedTerminal', 60), String(launchConsole()));

        // The breakpoint in the loop. The keys must not go to the Solution Explorer's webview, which had the focus: the editor area first
        for (let i = 0; i < 3 && !(await editorTabs(win)).includes('Program.cs'); i++) {
            await win.locator('.part.editor').first().click({ position: { x: 200, y: 200 } }).catch(() => {});
            await win.keyboard.press('Control+p');
            await win.keyboard.type('Program.cs');
            await win.waitForTimeout(1200);
            await win.keyboard.press('Enter');
            await win.waitForTimeout(2000); // deliberate: the pause of the retry loop above (until Program.cs is open)
        }
        check('Program.cs is open', (await editorTabs(win)).includes('Program.cs'), JSON.stringify(await editorTabs(win)));
        await win.keyboard.press('Control+g');
        await win.keyboard.type(String(BREAKPOINT_LINE));
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500);
        await editor().locator('.view-lines').first().focus().catch(() => {});
        await win.keyboard.press('F9');
        check('the breakpoint is set (F9)', await waitFor(async () => await breakpointGlyphs() > 0, 5));

        await part('integratedTerminal (the default)', async () => {
            const info = await startAndStop('integratedTerminal');
            if (info && honoursConsole) {
                const inTerminal = await waitFor(async () => (await allTerminalText()).includes('HELLO-CONSOLE-MARKER'), 20);
                check('integratedTerminal: the app\'s output is in a VS Code terminal', inTerminal, (await allTerminalText()).slice(-1500));
                check('integratedTerminal: the app has a terminal (its output is not redirected)', info.outputRedirected === false, JSON.stringify(info));
            } else if (info) {
                await inDebugConsole('integratedTerminal', info);
            }
            await stop('integratedTerminal');
        });

        await part('externalTerminal', async () => {
            setConsole('externalTerminal');
            check('changing the setting rewrites "console": "externalTerminal" in launch.json', await waitFor(async () => launchConsole() === 'externalTerminal', 30), String(launchConsole()));
            if (noTerminalApp) { console.log(noTerminalApp); return; }
            // The terminals of the run before are closed, so that any output of this run would be new
            await runCommand(win, 'Terminal: Kill All Terminals');
            await win.waitForTimeout(1500);
            const info = await startAndStop('externalTerminal');
            if (info) {
                await win.waitForTimeout(2000); // deliberate: the app's output must NOT reach a VS Code terminal; it would within this
                const text = await allTerminalText();
                check('externalTerminal: the app\'s output is in no VS Code terminal', !text.includes('HELLO-CONSOLE-MARKER'), text.slice(-1500));
                const log = existsSync(terminalLog) ? readFileSync(terminalLog, 'utf8') : '';
                if (process.platform === 'linux') console.log(`      the external terminal's call: ${log.trim()}`);
                if (!honoursConsole) {
                    await inDebugConsole('externalTerminal', info);
                    if (process.platform === 'linux') check('externalTerminal: netcoredbg starts no external terminal', log === '', log);
                } else if (process.platform === 'linux') {
                    // Microsoft's debugger runs its launcher there (vsdbg --interpreter=vscode --connection=...), which starts the app
                    check('externalTerminal: VS Code started the external terminal (terminal.external.linuxExec)', log.includes('bash -c'), log || '(never called)');
                } else if (process.platform === 'win32') {
                    // The integrated terminal's console is shared with its shell (pwsh) and vsdbg; a console of its own has the app alone
                    const table = windowsProcesses();
                    const onConsole = (info.consoleProcesses ?? []).map(pid => `${table.get(pid)?.name}(${pid})`);
                    console.log(`      externalTerminal: on the app's console ${JSON.stringify(onConsole)}`);
                    check('externalTerminal: the app has a console window of its own (GetConsoleWindow is not 0)', Number(info.consoleWindow) !== 0, JSON.stringify(info));
                    check('externalTerminal: no shell is on the app\'s console (it is not a VS Code terminal\'s)', !onConsole.some(p => /^(pwsh|powershell|cmd|bash)\.exe/i.test(p)), JSON.stringify(onConsole));
                    check('externalTerminal: the app\'s console takes input (not redirected)', info.inputRedirected === false && info.outputRedirected === false, JSON.stringify(info));
                }
            }
            await stop('externalTerminal');
        });

        /** Starts Hello by `how` (Ctrl+F5 does not stop at the breakpoint); the external terminal's calls during the run, the terminals' text */
        const runBy = async (label, how, debugged) => {
            rmSync(join(project, 'started.json'), { force: true });
            await runCommand(win, 'Terminal: Kill All Terminals');
            await win.waitForTimeout(1000);
            const calls = () => (existsSync(terminalLog) ? readFileSync(terminalLog, 'utf8') : '').split('\n').filter(Boolean).length;
            const before = calls();
            await how();
            const ran = await waitFor(async () => startedInfo() !== undefined, 300);
            if (!ran) await screenshotFailure(win);
            check(`${label}: Hello starts`, ran, (await allTerminalText()).slice(-1500));
            const info = startedInfo();
            if (info) started.push(info.pid);
            if (debugged) check(`${label}: the debugger stops at the breakpoint`, await waitFor(async () => await pausedLine() > 0, 60));
            else { await win.waitForTimeout(2000); check(`${label}: no debugger stops it`, await pausedLine() === 0); } // deliberate: without the debugger nothing may stop; a stop would come within this
            await win.waitForTimeout(1500);
            const text = await allTerminalText();
            const result = { info, newCalls: calls() - before, inTerminal: text.includes('HELLO-CONSOLE-MARKER') };
            await stop(label);
            return result;
        };

        await part('externalTerminal: Ctrl+F5, Start New Instance, a startup profile', async () => {
            // The setting is still externalTerminal (above)
            if (noTerminalApp) { console.log(noTerminalApp); return; }
            const ways = [
                ['Ctrl+F5', async () => {
                    await win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } }).catch(() => {});
                    await win.keyboard.press('Control+F5');
                }, false],
                ['Debug > Start New Instance', async () => {
                    const tree = await openSolutionExplorer(win);
                    await contextMenu(win, tree, 'Hello', ['Debug', 'Start New Instance']);
                }, true],
                ['a startup profile', async () => {
                    writeFileSync(join(folder, 'Demo.slnLaunch'), JSON.stringify([{ Name: 'Hello only', Projects: [{ Path: 'Hello\\Hello.csproj', Action: 'Start' }] }], null, 2));
                    await win.waitForTimeout(2000);
                    await runCommand(win, '.NET: Select Startup Profile...');
                    await pickQuick(win, /^Hello only/);
                    await waitFor(async () => /"compounds"/.test(readFileSync(join(folder, '.vscode/launch.json'), 'utf8')), 20);
                    await runCommand(win, 'Debug: Start Debugging');
                }, true],
            ];
            for (const [label, how, debugged] of ways) {
                const { info, newCalls, inTerminal } = await runBy(`externalTerminal, ${label}`, how, debugged);
                if (!info) continue;
                check(`externalTerminal, ${label}: the app's output is in no VS Code terminal`, !inTerminal);
                if (!honoursConsole) {
                    await inDebugConsole(`externalTerminal, ${label}`, info);
                    if (process.platform === 'linux') check(`externalTerminal, ${label}: netcoredbg starts no external terminal`, newCalls === 0, String(newCalls));
                } else if (process.platform === 'linux') {
                    check(`externalTerminal, ${label}: the external terminal is started (terminal.external.linuxExec)`, newCalls === 1, String(newCalls));
                } else if (process.platform === 'win32') {
                    check(`externalTerminal, ${label}: the app has a console window of its own`, Number(info.consoleWindow) !== 0, JSON.stringify(info));
                }
            }
            // Back to the single startup project for the part below
            rmSync(join(folder, 'Demo.slnLaunch'), { force: true });
            await waitFor(async () => !/"compounds"/.test(readFileSync(join(folder, '.vscode/launch.json'), 'utf8')), 20);
        });

        await part('internalConsole', async () => {
            setConsole('internalConsole');
            check('changing the setting rewrites "console": "internalConsole" in launch.json', await waitFor(async () => launchConsole() === 'internalConsole', 30), String(launchConsole()));
            rmSync(join(project, 'readline.json'), { force: true });
            const info = await startAndStop('internalConsole');
            if (info) {
                const shown = await waitFor(async () => (await debugConsoleText('HELLO-CONSOLE-MARKER')).includes('HELLO-CONSOLE-MARKER'), 20);
                check('internalConsole: the app\'s output is in the Debug Console', shown, await debugConsoleText(''));
                check('internalConsole: the app\'s input is redirected', info.inputRedirected === true, JSON.stringify(info));
                const readLine = () => { try { return JSON.parse(readFileSync(join(project, 'readline.json'), 'utf8')); } catch { return undefined; } };
                // The Debug Console has no input: ReadLine returns null (input closed) or keeps waiting (an open pipe nobody writes to)
                await waitFor(async () => readLine() !== undefined, 5);
                console.log(`      internalConsole: ReadLine ${readLine() ? `returned ${JSON.stringify(readLine().line)}` : 'still waits after 5 s'}`);
                check('internalConsole: Console.ReadLine gets nothing (null, or it keeps waiting)', (readLine()?.line ?? null) === null, JSON.stringify(readLine()));
            }
            await stop('internalConsole');
        });
    } finally {
        await app.close();
        for (const pid of started) if (alive(pid)) { console.log(`      killing the app ${pid}, still running`); try { process.kill(pid); } catch { /* gone */ } }
        if (process.platform === 'win32') {
            // The console window VS Code opened waits on "pause" after the app ended
            try {
                const table = windowsProcesses();
                for (const [pid, p] of table) if (p.name === 'cmd.exe' && /Hello/.test(p.commandLine)) { console.log(`      closing the console ${pid}: ${p.commandLine}`); try { process.kill(pid); } catch { /* gone */ } }
            } catch { /* no table */ }
        }
    }
}
