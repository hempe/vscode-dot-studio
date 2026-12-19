// PROBE (probe/own-debugger, 2026-12-19): can a Blazor WebAssembly app's browser code be debugged with no C# extension at all? Its
// browser side never used the .NET debugger: the C# extension's `blazorwasm` type starts the app and VS Code's own JavaScript debugger
// (js-debug, built into VS Code and VSCodium) with `inspectUri` pointing at the app's debugging proxy. Here: the app runs outside VS Code
// (`dotnet run`), VS Code starts only a `pwa-chrome` launch (Brave) with that inspectUri; a breakpoint in Greeter.cs must stop.
//   PW_CSHARP=none PW_DISPLAY=89 ./run.sh check-own-debugger-blazor.mjs
import { execSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, check, part, runCommand, pickQuick, screenshotFailure } from './lib.mjs';
import { cursorAt } from './lib-refactor.mjs';

const PORT = 5299;
const inspectUri = '{wsProtocol}://{url.hostname}:{url.port}/_framework/debug/ws-proxy?browser={browserInspectUri}';
const launchJson = { version: '0.2.0', configurations: [{
    name: 'Browser', type: 'pwa-chrome', request: 'launch', url: `http://localhost:${PORT}/counter`, runtimeExecutable: process.env.BROWSER ?? '/usr/bin/brave',
    inspectUri, webRoot: '${workspaceFolder}/WasmApp', timeout: 60000, runtimeArgs: ['--no-first-run', '--no-default-browser-check'],
}] };
const ws = prepareWorkspace({}, { '.vscode/launch.json': JSON.stringify(launchJson, null, 2) });
const sh = command => execSync(command, { cwd: ws.folder, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
sh('dotnet new blazorwasm -n WasmApp -o WasmApp');
writeFileSync(join(ws.folder, 'WasmApp/Greeter.cs'), `namespace WasmApp;

public static class Greeter
{
    public static int Next(int value)
    {
        var next = value + 1;
        return next;
    }
}
`);
writeFileSync(join(ws.folder, 'WasmApp/Pages/Counter.razor'), `@page "/counter"
<p role="status">Current count: @currentCount</p>

@code {
    private int currentCount = 0;
    private System.Threading.Timer? timer;

    protected override void OnInitialized()
    {
        timer = new System.Threading.Timer(_ => InvokeAsync(Tick), null, 1000, 1000);
    }

    private void Tick()
    {
        currentCount = WasmApp.Greeter.Next(currentCount);
        StateHasChanged();
    }
}
`);
sh('dotnet build WasmApp/WasmApp.csproj -nologo -v q');
const server = spawn('dotnet', ['run', '--no-build', '--project', 'WasmApp/WasmApp.csproj', '--urls', `http://localhost:${PORT}`], { cwd: ws.folder, stdio: 'ignore', detached: true, env: { ...process.env, ASPNETCORE_ENVIRONMENT: 'Development' } });

const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const texts = locator => locator.allInnerTexts().then(list => list.map(t => t.replace(/\s+/g, ' ').trim()), () => []);
const until = async (condition, seconds) => { for (let i = 0; i < seconds * 2; i++) { if (await condition()) return true; await win.waitForTimeout(500); } return false; };
try {
    await part('browser breakpoint without a C# extension', async () => {
        for (let i = 0; i < 60 && !await fetch(`http://localhost:${PORT}/`).then(r => r.ok, () => false); i++) await win.waitForTimeout(1000);
        await cursorAt(win, ws, 'WasmApp/Greeter.cs', 'var next = value + 1;');
        await win.keyboard.press('F9');
        await win.waitForTimeout(800);
        await runCommand(win, 'Debug: Select and Start Debugging');
        await pickQuick(win, /^Browser$/);
        const stopped = await until(async () => await win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false)
            && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0, 120);
        await win.screenshot({ path: join(process.env.PW_SHOTS ?? '/tmp', 'own-debugger-blazor.png') });
        const callStack = await texts(win.locator('.debug-call-stack .monaco-list-row'));
        const variables = await texts(win.locator('.debug-variables .monaco-list-row'));
        const tab = await win.locator('.tab.active').innerText().catch(() => '');
        console.log(`      tab ${JSON.stringify(tab)} call stack ${JSON.stringify(callStack.slice(0, 6))} variables ${JSON.stringify(variables.slice(0, 6))}`);
        check('the browser debugger stops in Greeter.cs (C# in WebAssembly) with no C# extension', stopped && /Greeter/.test(tab), JSON.stringify({ stopped, tab, callStack }));
        await runCommand(win, 'Debug: Stop').catch(() => {});
    });
} catch (error) {
    check('no exception', false, error.stack);
    await screenshotFailure(win);
} finally {
    await app.close();
    try { process.kill(-server.pid); } catch { server.kill(); }
}
