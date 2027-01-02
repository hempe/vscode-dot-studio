// The Debug Console side tours (lib-debug-console.mjs, run by check-debug-console.mjs and check-debug-console-open-vsx.mjs; docs/run-and-debug.md,
// "Where the console goes", GitHub issue #20): F5 on src/__fixtures__/debug-console (Hello) with the setting shinobi.debug.console. Every
// start must stop at the breakpoint (Variables: counter), and Stop must end the session and the app.
// S-debug-console: Microsoft's C# extension (vsdbg, only in Microsoft's VS Code: CODE_EXECUTABLE, so CI):
// - integratedTerminal (the default): launch.json's Startup configuration has "console": "integratedTerminal"; the marker shows in a
//   VS Code terminal, the app's output is not redirected
// - externalTerminal: changing the setting rewrites "console"; the marker is in no VS Code terminal. Windows: a console window of its own,
//   no shell on it, input not redirected. Linux: VS Code starts terminal.external.linuxExec (a script that logs its call and runs the
//   command: CI has no terminal emulator)
// - externalTerminal with Ctrl+F5, Debug > Start New Instance and a startup profile: Linux: the external terminal each time
// - internalConsole: the marker is in the Debug Console and Console.ReadLine gets no line
// S-debug-console-open-vsx: the Open VSX C# extension (netcoredbg), which ignores "console": with every setting the marker is in the Debug
// Console and the app's input and output are redirected; on Linux no external terminal is started. This tour also has the
// check-netcoredbg-exec.mjs step (#192: netcoredbg without the execute permission, in a VS Code of its own, not on Windows) and the
// inline values (check-inline-values.mjs) live in S-inline-values.
// Not a chapter itself (side/debug-console*.mjs are): no lib.mjs at the top level (list-ids.mjs).
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fresh, json, recorded } from '../steps-lib.mjs';
import { alive, debugConsoleText, runOutside } from './p8.mjs';
import { netcoredbgExecStep, netcoredbgMacStep } from './p8-netcoredbg.mjs';

const BREAKPOINT_LINE = 28;
const PROJECT = 'Hello';
/** The external terminal stand-in (Linux): logs its arguments and runs the command VS Code gives it (`-e bash -c '<command>; ...'`) */
const TERMINAL_DIR = join(tmpdir(), `shinobi-chain-terminal-${process.pid}`);
const TERMINAL = join(TERMINAL_DIR, 'fake-terminal.sh');
const TERMINAL_LOG = join(TERMINAL_DIR, 'external-terminal.log');
function terminalStandIn() {
    mkdirSync(TERMINAL_DIR, { recursive: true });
    if (!existsSync(TERMINAL)) {
        writeFileSync(TERMINAL, `#!/bin/sh\necho "$@" >> '${TERMINAL_LOG}'\nshift\nexec "$@" < /dev/null\n`);
        chmodSync(TERMINAL, 0o755);
    }
}
const terminalCalls = () => (existsSync(TERMINAL_LOG) ? readFileSync(TERMINAL_LOG, 'utf8') : '').split('\n').filter(Boolean).length;

/** F5 under the Open VSX debugger (netcoredbg) on macOS: its install lacks the execute permission, and after Fix It GitHub's macOS
 *  runners still started no session (#192, docs/troubleshooting.md): the steps that F5 there are a known issue on macOS */
export const NETCOREDBG_MAC = { on: ['macos'], issue: 192, why: 'macOS: F5 starts no netcoredbg session' };

const KINDS = {
    microsoft: { id: 'S-debug-console', title: "Where the console goes, with Microsoft's debugger (vsdbg)", launch: { csharp: true, microsoftOnly: true }, needs: ['env:CODE_EXECUTABLE'] },
    'open-vsx': { id: 'S-debug-console-open-vsx', title: 'Where the console goes, with the Open VSX debugger (netcoredbg)', launch: { csharp: 'open-vsx' } },
};

/** The helpers of lib-debug-console.mjs, bound to the step's ctx */
function tools(ctx, kind) {
    const { win, L } = ctx;
    const waitFor = (condition, seconds) => ctx.waitFor(condition, seconds, 500);
    const at = (...p) => ctx.at(PROJECT, ...p);
    const setConsole = value => {
        const path = ctx.at('.vscode/settings.json');
        let settings = {};
        try { settings = JSON.parse(readFileSync(path, 'utf8')); } catch { /* none */ }
        writeFileSync(path, JSON.stringify({ ...settings, 'shinobi.debug.console': value }, null, 2));
    };
    const launchConsole = () => {
        try { return readFileSync(ctx.at('.vscode/launch.json'), 'utf8').match(/"name":\s*"Startup"[\s\S]*?"console":\s*"(\w+)"/)?.[1]; } catch { return undefined; }
    };
    const toolbar = win.locator('.debug-toolbar');
    const pausedLine = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count();
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const breakpointGlyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    const variables = async () => (await win.locator('.debug-variables .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
    const startedInfo = () => { try { return JSON.parse(readFileSync(at('started.json'), 'utf8')); } catch { return undefined; } };
    /**
     * Every terminal's text: each terminal tab in turn (the DOM renders the active one); with `until`, it stops at the first terminal
     * that has it. A tab that takes no click is skipped after 2 s: Playwright's default 30 s per tab made a 20 s wait for the marker run
     * out while the marker was in the first terminal (S-debug-console.2, Linux and Windows, run 52835764172)
     */
    const allTerminalText = async until => {
        let text = await L.terminalText(win);
        if (until && text.includes(until)) return text;
        const tabs = win.locator('.terminal-tabs-entry, .tabs-list .monaco-list-row');
        for (let i = 0; i < await tabs.count().catch(() => 0); i++) {
            if (until && text.includes(until)) break;
            if (!await tabs.nth(i).click({ timeout: 2000 }).then(() => true, () => false)) continue;
            await win.waitForTimeout(300); // deliberate: the terminal tab's text is drawn after the click (a pause of this loop)
            text += `\n${await L.terminalText(win)}`;
        }
        return text;
    };
    const started = ctx.state.started ??= [];
    /** netcoredbg ignores "console": the app's output is in the Debug Console, its input and output redirected */
    const inDebugConsole = async (prefix, info) => {
        const shown = await waitFor(async () => (await debugConsoleText(ctx, 'HELLO-CONSOLE-MARKER')).includes('HELLO-CONSOLE-MARKER'), 20);
        ctx.record(`${prefix}output-in-debug-console`, shown, (await debugConsoleText(ctx, '')).slice(-1500));
        ctx.record(`${prefix}redirected`, info.outputRedirected === true && info.inputRedirected === true, json(info));
    };
    /** F5 with the console `mode`: the app starts, the breakpoint stops it; returns started.json */
    const startAndStop = async mode => {
        rmSync(at('started.json'), { force: true });
        await L.runCommand(win, 'Debug: Start Debugging');
        const ran = await waitFor(async () => startedInfo() !== undefined, 300);
        const info = startedInfo();
        ctx.record('f5-starts-the-app-it-wrote', ran, `${mode}: ${(await allTerminalText()).slice(-1500)}`);
        if (!info) return undefined;
        started.push(info.pid);
        const stopped = await waitFor(async () => await pausedLine() > 0, 60);
        const line = Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
        ctx.record('the-breakpoint-binds-and-the-debugger', stopped && line === BREAKPOINT_LINE, `${mode}: stopped ${stopped}, the editor at line ${line}`);
        if (stopped) {
            // the Locals scope can show collapsed (seen on CI): opened with a click
            await waitFor(async () => {
                const locals = win.locator('.debug-variables .monaco-list-row[aria-expanded="false"]').filter({ hasText: /^\s*Locals\s*$/ }).first();
                if (await locals.count()) await locals.click().catch(() => {});
                return (await variables()).some(v => v.startsWith('counter'));
            }, 20);
            ctx.record('the-variables-view-shows-counter', (await variables()).some(v => v.startsWith('counter')), `${mode}: ${json(await variables())}`);
        }
        return info;
    };
    const stop = async mode => {
        const info = startedInfo();
        await L.runCommand(win, 'Debug: Stop');
        const ended = await waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
        const gone = info ? await waitFor(async () => !alive(info.pid), 30) : false;
        ctx.record('stop-ends-the-debug-session-and', ended && (gone || !info), `${mode}: session ended ${ended}, process ${info?.pid} gone ${gone}`);
    };
    return { waitFor, setConsole, launchConsole, toolbar, pausedLine, editor, breakpointGlyphs, startedInfo, allTerminalText, inDebugConsole, startAndStop, stop, started };
}

const START_SLUGS = ['f5-starts-the-app-it-wrote', 'the-breakpoint-binds-and-the-debugger', 'the-variables-view-shows-counter', 'stop-ends-the-debug-session-and'];
const NETCOREDBG = ['output-in-debug-console', 'redirected'];

/** The side tour of one C# extension */
export function debugConsoleTour(kind) {
    const { id, title, launch, needs } = KINDS[kind];
    const honoursConsole = kind !== 'open-vsx';
    const s = n => `${id}.${n}`;
    const netcoredbgMac = kind === 'open-vsx' ? { knownIssue: NETCOREDBG_MAC } : {};
    // Microsoft's debugger on macOS starts the external terminal through Terminal.app's AppleScript, which GitHub's runner refuses ("AppleEvent
    // timed out (-1712)", run 51839554126): not a product fault, and no stand-in as terminal.external.linuxExec is on Linux
    const externalTerminalSystems = honoursConsole ? { only: ['linux', 'windows'] } : {};
    const ways = [
        ['ctrl-f5', 'Ctrl+F5', false],
        ['new-instance', 'Debug > Start New Instance', true],
        ['startup-profile', 'a startup profile', true],
    ];
    return {
        id, title, from: 'fixture:debug-console', fixture: { folder: 'Hello', settings: { 'shinobi.debug.console': 'integratedTerminal' } },
        leaves: 'Hello, nothing running, shinobi.debug.console internalConsole',
        launch: { ...launch, args: ['--password-store=basic'], ...(process.platform === 'linux' ? { userSettings: { 'terminal.external.linuxExec': TERMINAL } } : {}) },
        ...(needs ? { needs } : {}),
        steps: [
            {
                id: s(1), title: 'Hello the startup project: launch.json\'s Startup configuration has "console": "integratedTerminal"; a breakpoint in its loop', budget: 300,
                tour: {
                    do: 'Right-click **Hello** > **Set as Startup Project**; open **Program.cs**, **F9** on the `// breakpoint` line.',
                    expect: 'launch.json\'s Startup configuration has "console": "integratedTerminal"; the breakpoint is set.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const { win, L } = ctx;
                    terminalStandIn();
                    const t = tools(ctx, kind);
                    const restore = await runOutside('dotnet', ['restore', 'Demo.slnx'], { cwd: ctx.ws.folder, seconds: 200 });
                    if (restore.code !== 0) ctx.note(`dotnet restore: ${restore.out.slice(-500)}`);
                    const tree = await ctx.tree();
                    await L.expandPath(win, tree, ['Demo']);
                    // the menu has Set as Startup Project once MSBuild says Hello is an executable
                    let labels = [];
                    await ctx.waitFor(async () => (labels = await L.menuLabels(win, tree, 'Hello')).includes('Set as Startup Project'), 40, 2000);
                    if (labels.includes('Set as Startup Project')) await L.contextMenu(win, tree, 'Hello', ['Set as Startup Project']);
                    else ctx.note(`Hello's menu: ${json(labels)}`);
                    ctx.record('the-startup-configuration-in-launch-json', await t.waitFor(async () => t.launchConsole() === 'integratedTerminal', 60), String(t.launchConsole()));
                    for (let i = 0; i < 3 && !(await L.editorTabs(win)).includes('Program.cs'); i++) {
                        await win.locator('.part.editor').first().click({ position: { x: 200, y: 200 } }).catch(() => {});
                        await win.keyboard.press('Control+p');
                        await win.keyboard.type('Program.cs');
                        await win.waitForTimeout(1200); // deliberate: Quick Open's list fills (a pause of the retry loop)
                        await win.keyboard.press('Enter');
                        await ctx.waitFor(async () => (await L.editorTabs(win)).includes('Program.cs'), 3, 250);
                    }
                    ctx.record('program-cs-is-open', (await L.editorTabs(win)).includes('Program.cs'), json(await L.editorTabs(win)));
                    await win.keyboard.press('Control+g');
                    await win.keyboard.type(String(BREAKPOINT_LINE));
                    await win.keyboard.press('Enter');
                    await t.editor().locator('.view-lines').first().focus().catch(() => {});
                    await win.keyboard.press('F9');
                    ctx.record('the-breakpoint-is-set-f9', await t.waitFor(async () => await t.breakpointGlyphs() > 0, 5));
                },
                expect: recorded(['the-startup-configuration-in-launch-json', 'program-cs-is-open', 'the-breakpoint-is-set-f9']),
            },
            {
                id: s(2), title: 'integratedTerminal (the default): F5 stops at the breakpoint; ' + (honoursConsole ? 'the output is in a VS Code terminal' : 'netcoredbg puts the output in the Debug Console') + '; Stop ends it', budget: 420,
                ...netcoredbgMac,
                tour: {
                    do: 'Press **F5**; look at the Variables view and the terminal (or the Debug Console); **Debug: Stop**.',
                    expect: honoursConsole ? 'The debugger stops at the breakpoint (counter in Variables); HELLO-CONSOLE-MARKER in a VS Code terminal; Stop ends the app.'
                        : 'The debugger stops at the breakpoint; HELLO-CONSOLE-MARKER in the Debug Console (netcoredbg ignores "console"), input and output redirected; Stop ends the app.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    const info = await t.startAndStop('integratedTerminal');
                    if (info && honoursConsole) {
                        const inTerminal = await t.waitFor(async () => (await t.allTerminalText('HELLO-CONSOLE-MARKER')).includes('HELLO-CONSOLE-MARKER'), 20);
                        ctx.record('integratedterminal-the-app-s-output-is', inTerminal, (await t.allTerminalText()).slice(-1500));
                        ctx.record('integratedterminal-the-app-has-a-terminal', info.outputRedirected === false, json(info));
                    } else if (info) {
                        await t.inDebugConsole('', info);
                    }
                    await t.stop('integratedTerminal');
                },
                expect: recorded([...START_SLUGS, ...(honoursConsole ? ['integratedterminal-the-app-s-output-is', 'integratedterminal-the-app-has-a-terminal'] : NETCOREDBG)]),
            },
            {
                id: s(3), title: 'externalTerminal: the setting rewrites launch.json; F5: the output is in no VS Code terminal', budget: 420,
                ...netcoredbgMac, ...externalTerminalSystems,
                tour: {
                    do: 'Set **shinobi.debug.console** to **externalTerminal**; **Terminal: Kill All Terminals**; **F5**; **Debug: Stop**.',
                    expect: honoursConsole ? 'launch.json says "externalTerminal"; the marker is in no VS Code terminal (an external one has the app).'
                        : 'launch.json says "externalTerminal"; the marker is in no VS Code terminal but in the Debug Console (netcoredbg).',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const { win, L } = ctx;
                    const t = tools(ctx, kind);
                    t.setConsole('externalTerminal');
                    ctx.record('changing-the-setting-rewrites-console-externalterminal', await t.waitFor(async () => t.launchConsole() === 'externalTerminal', 30), String(t.launchConsole()));
                    // the terminals of the run before are closed, so that any output of this run would be new
                    await L.runCommand(win, 'Terminal: Kill All Terminals');
                    const callsBefore = terminalCalls();
                    const info = await t.startAndStop('externalTerminal');
                    if (info) {
                        // the app's output must NOT reach a VS Code terminal: watched for a while, judged by the end
                        await ctx.waitFor(async () => (await t.allTerminalText()).includes('HELLO-CONSOLE-MARKER'), 2, 500);
                        const text = await t.allTerminalText();
                        ctx.record('externalterminal-the-app-s-output-is', !text.includes('HELLO-CONSOLE-MARKER'), text.slice(-1500));
                        if (!honoursConsole) await t.inDebugConsole('', info);
                        ctx.state.external = { info, newCalls: terminalCalls() - callsBefore, log: existsSync(TERMINAL_LOG) ? readFileSync(TERMINAL_LOG, 'utf8') : '' };
                    }
                    await t.stop('externalTerminal');
                },
                expect: recorded(['changing-the-setting-rewrites-console-externalterminal', ...START_SLUGS, 'externalterminal-the-app-s-output-is', ...(honoursConsole ? [] : NETCOREDBG)]),
            },
            {
                id: s(4), title: honoursConsole ? 'externalTerminal on Linux: VS Code started terminal.external.linuxExec' : 'externalTerminal on Linux: netcoredbg starts no external terminal',
                budget: 30, only: ['linux'],
                tour: { do: '(the external terminal stand-in\'s log)', expect: honoursConsole ? 'It was called with bash -c and vsdbg\'s launcher.' : 'It was never called.', doc: 'docs/run-and-debug.md' },
                run: async ctx => {
                    const { newCalls, log } = ctx.state.external ?? { newCalls: -1, log: '(no external terminal run: the step before failed)' };
                    if (honoursConsole) ctx.record('externalterminal-vs-code-started-the-external', newCalls > 0 && log.includes('bash -c'), log || '(never called)');
                    else ctx.record('externalterminal-netcoredbg-starts-no-external-terminal', newCalls === 0, log);
                },
                expect: recorded([honoursConsole ? 'externalterminal-vs-code-started-the-external' : 'externalterminal-netcoredbg-starts-no-external-terminal']),
            },
            ...(honoursConsole ? [{
                id: s(5), title: 'externalTerminal on Windows: the app has a console window of its own, no shell on it, input not redirected', budget: 60, only: ['windows'],
                tour: { do: '(started.json of the externalTerminal run, the process table)', expect: 'GetConsoleWindow is not 0; no pwsh, cmd or bash on the app\'s console; input and output not redirected.', doc: 'docs/run-and-debug.md' },
                run: async ctx => {
                    const info = ctx.state.external?.info ?? {};
                    const table = await windowsProcesses();
                    const onConsole = (info.consoleProcesses ?? []).map(pid => `${table.get(pid)?.name}(${pid})`);
                    ctx.record('externalterminal-the-app-has-a-console', Number(info.consoleWindow) !== 0, json(info));
                    ctx.record('externalterminal-no-shell-is-on-the', !onConsole.some(p => /^(pwsh|powershell|cmd|bash)\.exe/i.test(p)), json(onConsole));
                    ctx.record('externalterminal-the-app-s-console-takes', info.inputRedirected === false && info.outputRedirected === false, json(info));
                },
                expect: recorded(['externalterminal-the-app-has-a-console', 'externalterminal-no-shell-is-on-the', 'externalterminal-the-app-s-console-takes']),
            }] : []),
            {
                id: s(6), title: 'externalTerminal with Ctrl+F5, Debug > Start New Instance and a startup profile: Hello starts each way, the output in no VS Code terminal', budget: 900,
                ...netcoredbgMac, ...externalTerminalSystems,
                tour: {
                    do: 'Press **Ctrl+F5**, then **Debug** > **Start New Instance** on Hello, then select the startup profile "Hello only" and **F5**; stop each.',
                    expect: 'Each start runs Hello (the debugged ones stop at the breakpoint, Ctrl+F5 does not); the marker is in no VS Code terminal.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const { win, L } = ctx;
                    const t = tools(ctx, kind);
                    ctx.state.ways = {};
                    for (const [key, label, debugged] of ways) {
                        rmSync(ctx.at(PROJECT, 'started.json'), { force: true });
                        await L.runCommand(win, 'Terminal: Kill All Terminals');
                        const before = terminalCalls();
                        if (key === 'ctrl-f5') {
                            await win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } }).catch(() => {});
                            await win.keyboard.press('Control+F5');
                        } else if (key === 'new-instance') {
                            const tree = await L.openSolutionExplorer(win);
                            await L.contextMenu(win, tree, 'Hello', ['Debug', 'Start New Instance']);
                        } else {
                            writeFileSync(ctx.at('Demo.slnLaunch'), JSON.stringify([{ Name: 'Hello only', Projects: [{ Path: 'Hello\\Hello.csproj', Action: 'Start' }] }], null, 2));
                            await ctx.waitFor(async () => {
                                await L.runCommand(win, '.NET: Select Startup Profile...');
                                const items = await L.quickItems(win);
                                if (items.some(i => /^Hello only/.test(i))) return true;
                                await win.keyboard.press('Escape');
                                return false;
                            }, 20, 1000);
                            await L.pickQuick(win, /^Hello only/);
                            await ctx.file('.vscode/launch.json', text => /"compounds"\s*:\s*\[\s*\{/.test(text), 20);
                            await L.runCommand(win, 'Debug: Start Debugging');
                        }
                        const ran = await t.waitFor(async () => t.startedInfo() !== undefined, 300);
                        ctx.record('hello-starts', ran, `${label}: ${(await t.allTerminalText()).slice(-1500)}`);
                        const info = t.startedInfo();
                        if (info) t.started.push(info.pid);
                        if (debugged) ctx.record('the-debugger-stops-at-the-breakpoint', await t.waitFor(async () => await t.pausedLine() > 0, 60), label);
                        else {
                            // without the debugger nothing may stop: watched for a while, judged by the end
                            await ctx.waitFor(async () => await t.pausedLine() > 0, 2, 250);
                            ctx.record('no-debugger-stops-it', await t.pausedLine() === 0, label);
                        }
                        await ctx.waitFor(async () => (await t.allTerminalText()).includes('HELLO-CONSOLE-MARKER'), 1.5, 500);
                        const inTerminal = (await t.allTerminalText()).includes('HELLO-CONSOLE-MARKER');
                        ctx.record('externalterminal-the-app-s-output-is', !inTerminal, label);
                        if (info && !honoursConsole) await t.inDebugConsole('', info);
                        ctx.state.ways[key] = { info, newCalls: terminalCalls() - before };
                        await t.stop(label);
                    }
                    // back to the single startup project for the step below
                    rmSync(ctx.at('Demo.slnLaunch'), { force: true });
                    // the profile's "Startup" compound removed: the extension leaves an empty "compounds": [] behind, so "no compounds key" ran
                    // its 20 s each run (2026-12-30); an entry in the array is what has to go
                    await ctx.file('.vscode/launch.json', text => !/"compounds"\s*:\s*\[\s*\{/.test(text), 20);
                },
                expect: recorded(['hello-starts', 'the-debugger-stops-at-the-breakpoint', 'no-debugger-stops-it', 'externalterminal-the-app-s-output-is', ...(honoursConsole ? [] : NETCOREDBG),
                    'stop-ends-the-debug-session-and']),
            },
            {
                id: s(7), title: honoursConsole ? 'The three ways on Linux: the external terminal is started each time' : 'The three ways on Linux: netcoredbg starts no external terminal',
                budget: 30, only: ['linux'],
                tour: { do: '(the external terminal stand-in\'s log)', expect: honoursConsole ? 'One call per start.' : 'No call.', doc: 'docs/run-and-debug.md' },
                run: async ctx => {
                    for (const [key, label] of ways) {
                        const calls = ctx.state.ways?.[key]?.newCalls;
                        if (honoursConsole) ctx.record('externalterminal-the-external-terminal-is-started', calls === 1, `${label}: ${calls}`);
                        else ctx.record('externalterminal-netcoredbg-starts-no-external-terminal', calls === 0, `${label}: ${calls}`);
                    }
                },
                expect: recorded([honoursConsole ? 'externalterminal-the-external-terminal-is-started' : 'externalterminal-netcoredbg-starts-no-external-terminal']),
            },
            ...(honoursConsole ? [{
                id: s(8), title: 'The three ways on Windows: the app has a console window of its own each time', budget: 30, only: ['windows'],
                tour: { do: '(started.json of each start)', expect: 'GetConsoleWindow is not 0.', doc: 'docs/run-and-debug.md' },
                run: async ctx => {
                    for (const [key, label] of ways) {
                        const info = ctx.state.ways?.[key]?.info;
                        ctx.record('externalterminal-the-app-has-a-console', Number(info?.consoleWindow ?? 0) !== 0, `${label}: ${json(info)}`);
                    }
                },
                expect: recorded(['externalterminal-the-app-has-a-console']),
            }] : []),
            {
                id: s(9), title: 'internalConsole: the output in the Debug Console, the input redirected, Console.ReadLine gets nothing', budget: 420,
                ...netcoredbgMac,
                tour: {
                    do: 'Set **shinobi.debug.console** to **internalConsole**; **F5**; **Debug: Stop**.',
                    expect: 'launch.json says "internalConsole"; HELLO-CONSOLE-MARKER in the Debug Console; ReadLine returns null or keeps waiting.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    t.setConsole('internalConsole');
                    ctx.record('changing-the-setting-rewrites-console-internalconsole', await t.waitFor(async () => t.launchConsole() === 'internalConsole', 30), String(t.launchConsole()));
                    rmSync(ctx.at(PROJECT, 'readline.json'), { force: true });
                    const info = await t.startAndStop('internalConsole');
                    if (info) {
                        const shown = await t.waitFor(async () => (await debugConsoleText(ctx, 'HELLO-CONSOLE-MARKER')).includes('HELLO-CONSOLE-MARKER'), 20);
                        ctx.record('internalconsole-the-app-s-output-is', shown, (await debugConsoleText(ctx, '')).slice(-1500));
                        ctx.record('internalconsole-the-app-s-input-is', info.inputRedirected === true, json(info));
                        const readLine = () => { try { return JSON.parse(readFileSync(ctx.at(PROJECT, 'readline.json'), 'utf8')); } catch { return undefined; } };
                        // the Debug Console has no input: ReadLine returns null (input closed) or keeps waiting (an open pipe nobody writes to)
                        await t.waitFor(async () => readLine() !== undefined, 5);
                        ctx.record('internalconsole-console-readline-gets-nothing-null', (readLine()?.line ?? null) === null, json(readLine()));
                    }
                    await t.stop('internalConsole');
                    for (const pid of t.started) if (alive(pid)) try { process.kill(pid); } catch { /* gone */ }
                    if (process.platform === 'win32') {
                        // the console window VS Code opened waits on "pause" after the app ended
                        for (const [pid, p] of await windowsProcesses()) if (p.name === 'cmd.exe' && /Hello/.test(p.commandLine)) try { process.kill(pid); } catch { /* gone */ }
                    }
                    await fresh(ctx);
                },
                expect: recorded(['changing-the-setting-rewrites-console-internalconsole', ...START_SLUGS, 'internalconsole-the-app-s-output-is', 'internalconsole-the-app-s-input-is',
                    'internalconsole-console-readline-gets-nothing-null']),
            },
            ...(kind === 'open-vsx' ? [netcoredbgExecStep(s(10)), netcoredbgMacStep(s(11))] : []),
        ],
    };
}

/** The Windows process table: pid -> { name, parent, commandLine } */
async function windowsProcesses() {
    const r = await runOutside('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { seconds: 60 });
    try { return new Map(JSON.parse(r.out).map(p => [p.ProcessId, { name: p.Name, parent: p.ParentProcessId, commandLine: p.CommandLine ?? '' }])); } catch { return new Map(); }
}
