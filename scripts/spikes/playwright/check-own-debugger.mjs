// PROBE (probe/own-debugger, 2026-12-19), not a product check: our own debug type `shinobi-dotnet` (src/services/debug/ownDebugger) in the
// real VS Code. Run with the adapter in PW_OWN_DEBUGGER and PW_CSHARP=none (no C# extension) or open-vsx, e.g.
//   PW_OWN_DEBUGGER='["/x/netcoredbg","--interpreter=vscode"]' PW_CSHARP=none PW_DISPLAY=89 ./run.sh check-own-debugger.mjs
// A console app (Probe) with coreclr configurations in launch.json, started from Run and Debug (no Solution Explorer involved):
// - a breakpoint in an async method stops; Call Stack, Variables and inline values show; F10 steps
// - the Breakpoints section lists the adapter's exception filters with readable labels; Edit Condition... is offered on them
// - a configuration with "noDebug": true runs without a debugger (the app prints ATTACHED=False)
// - "console": "integratedTerminal": where the app's output goes (terminal or Debug Console)
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { prepareWorkspace, launch, check, part, runCommand, pickQuick, terminalText, screenshotFailure } from './lib.mjs';
import { cursorAt } from './lib-refactor.mjs';

const csproj = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
`;
const program = `using System.Diagnostics;

Console.WriteLine($"ATTACHED={Debugger.IsAttached}");
var total = await Compute(20);
try { throw new InvalidOperationException("on purpose"); } catch (InvalidOperationException) { }
if (args.Contains("read")) { Console.Write("NAME? "); Console.WriteLine($"HELLO {Console.ReadLine()}"); }
Console.WriteLine($"DONE {total}");

static async Task<int> Compute(int count)
{
    await Task.Delay(10);
    var sum = count * 2;
    sum += 1;
    return sum;
}
`;
const cfg = (name, extra = {}) => ({ name, type: 'coreclr', request: 'launch', program: '${workspaceFolder}/Probe/bin/Debug/net10.0/Probe.dll', cwd: '${workspaceFolder}/Probe', console: 'internalConsole', stopAtEntry: false, ...extra });
const launchJson = { version: '0.2.0', configurations: [cfg('Probe'), cfg('Probe noDebug', { noDebug: true }), cfg('Probe terminal', { console: 'integratedTerminal', args: ['read'] })] };
const ws = prepareWorkspace({}, { 'Probe/Probe.csproj': csproj, 'Probe/Program.cs': program, '.vscode/launch.json': JSON.stringify(launchJson, null, 2) });
execFileSync('dotnet', ['build', 'Probe/Probe.csproj', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });

const which = `${process.env.PW_OWN_DEBUGGER ? JSON.parse(process.env.PW_OWN_DEBUGGER)[0].split('/').pop() : 'no probe'} / C#: ${process.env.PW_CSHARP ?? 'default'}`;
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const texts = locator => locator.allInnerTexts().then(list => list.map(t => t.replace(/\s+/g, ' ').trim()), () => []);
const debugConsole = async () => {
    if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
    await win.waitForTimeout(500);
    return (await texts(win.locator('.repl .monaco-list-row'))).join('\n');
};
const until = async (condition, seconds) => { for (let i = 0; i < seconds * 2; i++) { if (await condition()) return true; await win.waitForTimeout(500); } return false; };
const paused = () => until(async () => await win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false)
    && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0, 90);
const sessionEnded = () => until(async () => !await win.locator('.debug-toolbar').isVisible().catch(() => false), 60);
const inTerminalFirst = terminal => /ATTACHED=/.test(terminal);
async function start(name) {
    await runCommand(win, 'Debug: Select and Start Debugging');
    await pickQuick(win, new RegExp(`^${name}$`));
}

try {
    console.log(`adapter: ${which}`);
    await part('breakpoint, variables, stepping', async () => {
        await cursorAt(win, ws, 'Probe/Program.cs', 'var sum = count * 2;');
        await win.keyboard.press('F9');
        await win.waitForTimeout(800);
        const started = Date.now();
        await start('Probe');
        const stopped = await paused();
        check(`${which}: stops at the breakpoint in the async method`, stopped);
        if (!stopped) return;
        console.log(`      stopped ${Date.now() - started} ms after the start`);
        // the stopped thread's frames and the Locals scope may stay collapsed: open them as a user would
        await win.locator('.debug-call-stack .monaco-list-row').filter({ hasText: /PAUSED ON BREAKPOINT/ }).first().click().catch(() => {});
        await win.waitForTimeout(1000);
        const locals = win.locator('.debug-variables .monaco-list-row[aria-expanded="false"]').filter({ hasText: /^\s*Locals\s*$/ }).first();
        if (await locals.isVisible().catch(() => false)) await locals.click().catch(() => {});
        await until(async () => (await texts(win.locator('.debug-variables .monaco-list-row'))).some(row => /count/.test(row))
            && (await texts(win.locator('.debug-call-stack .monaco-list-row'))).some(row => /Compute/.test(row)), 15);
        const callStack = await texts(win.locator('.debug-call-stack .monaco-list-row'));
        const variables = await texts(win.locator('.debug-variables .monaco-list-row'));
        const inline = await texts(win.locator('.monaco-editor .debug-inline-value'));
        console.log(`      call stack ${JSON.stringify(callStack.filter(row => !/PAUSED$/.test(row)).slice(0, 4))}`);
        console.log(`      variables ${JSON.stringify(variables.slice(0, 8))}`);
        console.log(`      inline values ${JSON.stringify(inline)}`);
        check(`${which}: the call stack names Compute`, callStack.some(row => /Compute/.test(row)), JSON.stringify(callStack));
        check(`${which}: the Variables view shows count = 20`, variables.some(row => /^count( \[int\])?:? ?20/.test(row) || /count.*20/.test(row)), JSON.stringify(variables));
        check(`${which}: inline values show count = 20`, inline.some(v => /count = 20/.test(v)), JSON.stringify(inline));
        await win.screenshot({ path: join(process.env.PW_SHOTS ?? '/tmp', 'own-debugger-stopped.png') });
        await win.keyboard.press('F10');
        await win.waitForTimeout(2500);
        const afterStep = await texts(win.locator('.debug-variables .monaco-list-row'));
        check(`${which}: after F10 sum = 40`, afterStep.some(row => /sum.*40/.test(row)), JSON.stringify(afterStep));

        // The Breakpoints section: the adapter's exception filters and whether Edit Condition... is offered
        const rows = await texts(win.locator('.debug-breakpoints .monaco-list-row'));
        console.log(`      breakpoints section ${JSON.stringify(rows)}`);
        check(`${which}: exception filter "All Exceptions" listed`, rows.some(row => /All Exceptions/i.test(row)), JSON.stringify(rows));
        const all = win.locator('.debug-breakpoints .monaco-list-row').filter({ hasText: /^\s*all\s*$|All Exceptions/i }).first();
        await all.click({ button: 'right' }).catch(() => {});
        await win.waitForTimeout(800);
        const menu = await texts(win.locator('.monaco-menu .action-label'));
        console.log(`      its menu ${JSON.stringify(menu.filter(Boolean))}`);
        check(`${which}: Edit Condition... offered on the exception filter`, menu.some(item => /Edit Condition/.test(item)), JSON.stringify(menu));
        await win.keyboard.press('Escape');
        await runCommand(win, 'Debug: Remove All Breakpoints');
        await runCommand(win, 'Debug: Continue');
        check(`${which}: the session ends after Continue`, await sessionEnded());
        const output = await debugConsole();
        check(`${which}: F5: the app ran under the debugger (ATTACHED=True)`, /ATTACHED=True/.test(output), output.slice(-600));
    });

    await part('noDebug', async () => {
        await runCommand(win, 'Debug: Clear Console');
        await start('Probe noDebug');
        await sessionEnded();
        const output = await debugConsole();
        check(`${which}: noDebug: the app ran without a debugger (ATTACHED=False)`, /ATTACHED=False/.test(output), output.slice(-600));
    });

    await part('console integratedTerminal', async () => {
        await runCommand(win, 'Debug: Clear Console');
        await start('Probe terminal');
        await win.waitForTimeout(6000);
        await runCommand(win, 'Terminal: Focus Terminal').catch(() => {});
        await win.waitForTimeout(1000);
        const terminal = await terminalText(win).catch(() => '');
        const output = inTerminalFirst(terminal) ? '' : await debugConsole();
        const inTerminal = /ATTACHED=True/.test(terminal);
        console.log(`      paused in the terminal run: ${await win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false)}; call stack ${JSON.stringify((await texts(win.locator('.debug-call-stack .monaco-list-row'))).slice(0, 3))}`);
        await win.screenshot({ path: join(process.env.PW_SHOTS ?? '/tmp', 'own-debugger-terminal.png') });
        console.log(`      terminal: ${JSON.stringify(terminal.slice(-300))}`);
        console.log(`      debug console: ${JSON.stringify(output.slice(-300))}`);
        check(`${which}: console integratedTerminal: the app's output is in the terminal`, inTerminal, `debug console: ${output.slice(-200)}`);
        if (inTerminal) {
            await runCommand(win, 'Terminal: Focus Terminal').catch(() => {});
            await win.waitForTimeout(500);
            await win.keyboard.type('Ada');
            await win.keyboard.press('Enter');
            await win.waitForTimeout(2000);
            check(`${which}: the app read a line typed into the terminal`, /HELLO Ada/.test(await terminalText(win).catch(() => '')), (await terminalText(win).catch(() => '')).slice(-300));
        }
        await runCommand(win, 'Debug: Stop').catch(() => {});
    });
} catch (error) {
    check('no exception', false, error.stack);
    await screenshotFailure(win);
} finally {
    await app.close();
}
