// docs/run-and-debug.md, ".NET Framework projects on Linux and macOS": running and debugging .NET Framework with Mono (Linux only; needs `mono`
// on the PATH, CI installs mono-complete for this check) and Microsoft's Mono Debug extension (monoDebug: true; CI: ci-install-csharp.mjs
// mono-debug), with the C# extension for the net10.0 build. On a copy of src/__fixtures__/net-framework (the .slnx; the .sln deleted) whose
// Legacy.App writes started.json (the runtime, whether a debugger is attached, its arguments and MARKER) and ends; its launch profile has
// commandLineArgs and environmentVariables.
// - net48: F5 starts Legacy.App under Mono in the debugger (launch.json's Startup has the type mono, with the profile's args and env), the
//   profile's environmentVariables and commandLineArgs reach the program; Ctrl+F5 starts it under Mono without a debugger, with the same
// - <TargetFrameworks>net48;net10.0</TargetFrameworks> written into the open project (no reload): F5 debugs the net10.0 build (coreclr,
//   .NET 10, debugger attached)
// - Select Framework > net48: F5 switches to Mono (the type mono, the program under Mono)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, settle, check, part, expandPath, contextMenu, runCommand, pickQuick, sh, screenshotFailure, appFramework, appFrameworkMajor } from './lib.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

if (process.platform !== 'linux') {
    console.log('SKIP  check-net-framework-mono.mjs runs on Linux only (Mono)');
    process.exit(0);
}
try { execFileSync('mono', ['--version'], { stdio: 'ignore' }); } catch {
    // CI installs Mono for this check: there a missing one is a failure
    if (process.env.CI) { console.log('FAIL  mono is not on the PATH'); process.exit(1); }
    console.log('SKIP  check-net-framework-mono.mjs needs Mono (`mono` on the PATH)');
    process.exit(0);
}

const ws = prepareFixture('net-framework', { 'shinobi.debug.console': 'internalConsole' });
rmSync(join(ws.folder, 'NetFramework.sln'));
const started = join(ws.folder, 'started.json');
const project = join(ws.folder, 'Legacy.App/Legacy.App.csproj');
writeFileSync(join(ws.folder, 'Legacy.App/Program.cs'), `using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using Newtonsoft.Json;

class Program
{
    static void Main(string[] args)
    {
        var info = new
        {
            framework = RuntimeInformation.FrameworkDescription,
            mono = Type.GetType("Mono.Runtime") != null,
            debuggerAttached = Debugger.IsAttached,
            args,
            marker = Environment.GetEnvironmentVariable("MARKER"),
        };
        File.WriteAllText(@"${started}", JsonConvert.SerializeObject(info));
        Console.WriteLine("LEGACY-STARTED");
    }
}
`);
mkdirSync(join(ws.folder, 'Legacy.App/Properties'), { recursive: true });
writeFileSync(join(ws.folder, 'Legacy.App/Properties/launchSettings.json'), JSON.stringify({
    profiles: { 'Legacy.App': { commandName: 'Project', commandLineArgs: 'one "two words"', environmentVariables: { MARKER: 'from-profile' } } },
}, null, 2));
console.log(await sh(ws, 'dotnet restore NetFramework.slnx --disable-build-servers').then(out => /error/i.test(out) ? out : 'restored'));

const { app, win } = await launch(ws, { csharp: true, monoDebug: true, args: ['--password-store=basic'] });
try {
    const until = async (fn, seconds) => {
        for (let i = 0; i < seconds * 2; i++) { if (await fn().catch(() => false)) return true; await win.waitForTimeout(500); }
        return false;
    };
    const info = () => { try { return JSON.parse(readFileSync(started, 'utf8')); } catch { return undefined; } };
    /** launch.json's Startup configuration (the extension writes it) */
    const startup = () => {
        try {
            const text = readFileSync(join(ws.folder, '.vscode/launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
            return JSON.parse(text).configurations.find(c => c.name === 'Startup');
        } catch { return undefined; }
    };
    const toolbar = win.locator('.debug-toolbar');
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    /** A key for VS Code with the focus in Program.cs's editor (a key pressed in a webview is lost) */
    const key = async combo => {
        await win.keyboard.press('Escape');
        if (!await editor().isVisible().catch(() => false)) {
            await win.locator('.part.editor').first().click({ position: { x: 300, y: 300 } }).catch(() => {});
            await win.keyboard.press('Control+p');
            await win.keyboard.type('Legacy.App/Program.cs');
            await win.waitForTimeout(1200);
            await win.keyboard.press('Enter');
            await win.waitForTimeout(1500);
        }
        const focused = () => win.evaluate(() => !!document.activeElement?.closest('.editor-group-container.active .monaco-editor'));
        for (let i = 0; i < 10 && !await focused(); i++) {
            await editor().locator('.view-lines').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
            await win.waitForTimeout(300);
        }
        await win.keyboard.press(combo);
    };
    /** Starts with the key and returns what the program wrote (undefined when it did not start within the wait) */
    const run = async combo => {
        rmSync(started, { force: true });
        await key(combo);
        const ok = await until(async () => !!info(), 240);
        if (!ok) await screenshotFailure(win);
        // The program ends at once: wait for its session to end too
        await until(async () => !await toolbar.isVisible(), 60);
        if (await toolbar.isVisible().catch(() => false)) { await win.keyboard.press('Shift+F5'); await win.waitForTimeout(2000); }
        return info();
    };
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['NetFramework']);
    await contextMenu(win, tree, 'Legacy.App', ['Set as Startup Project']);
    await checkEventually('(Set as Startup Project writes launch.json\'s Startup)', startup, Boolean, { timeout: 15000 });

    await part('net48: F5 under Mono with the profile', async () => {
        const out = await run('F5');
        console.log(`      F5: ${JSON.stringify(out)}; Startup: ${JSON.stringify(startup())}`);
        check('F5 on net48: launch.json\'s Startup has the type mono', startup()?.type === 'mono', JSON.stringify(startup()));
        check('F5 on net48: the program runs under Mono', !!out?.mono && /Mono/.test(out?.framework ?? ''), JSON.stringify(out));
        check('F5 on net48: in the debugger (Mono Debug)', out?.debuggerAttached === true, JSON.stringify(out));
        check('F5 on net48: the profile\'s environmentVariables reach the program (MARKER)', out?.marker === 'from-profile', JSON.stringify(out));
        check('F5 on net48: and its commandLineArgs', JSON.stringify(out?.args) === JSON.stringify(['one', 'two words']), JSON.stringify(out));
    });

    await part('net48: Ctrl+F5 under Mono without a debugger', async () => {
        const out = await run('Control+F5');
        console.log(`      Ctrl+F5: ${JSON.stringify(out)}`);
        check('Ctrl+F5 on net48: the program runs under Mono', !!out?.mono, JSON.stringify(out));
        check('Ctrl+F5 on net48: without a debugger', out?.debuggerAttached === false, JSON.stringify(out));
        check('Ctrl+F5 on net48: MARKER and the arguments reach it', out?.marker === 'from-profile' && JSON.stringify(out?.args) === JSON.stringify(['one', 'two words']), JSON.stringify(out));
    });

    await part(`net48;${tfm} written into the open project: F5 debugs ${tfm}`, async () => {
        writeFileSync(project, readFileSync(project, 'utf8').replace('<TargetFramework>net48</TargetFramework>', `<TargetFrameworks>net48;${tfm}</TargetFrameworks>`));
        // The project's watcher reads it again and the extension writes Startup for the newest framework (GitHub issue #57: it kept net48)
        const rewritten = await until(async () => startup()?.type === 'coreclr', 90);
        check(`the edit alone writes Startup again, for ${tfm} (no reload)`, rewritten, JSON.stringify(startup()));
        const out = await run('F5');
        console.log(`      F5: ${JSON.stringify(out)}; Startup: ${JSON.stringify(startup())}`);
        check(`F5 on net48;${tfm}: launch.json's Startup has the type coreclr and the ${tfm} program`, startup()?.type === 'coreclr' && (startup()?.program ?? '').includes(tfm), JSON.stringify(startup()));
        check(`F5 on net48;${tfm}: the program runs on .NET ${appFrameworkMajor()}, not Mono`, !out?.mono && new RegExp(`\\.NET ${appFrameworkMajor()}\\b`).test(out?.framework ?? ''), JSON.stringify(out));
        check(`F5 on net48;${tfm}: in the debugger`, out?.debuggerAttached === true, JSON.stringify(out));
    });

    await part('Select Framework > net48: F5 switches to Mono', async () => {
        await runCommand(win, '.NET: Select Framework');
        await pickQuick(win, /^net48\b/);
        await checkEventually('(Select Framework > net48 writes the net48 program into Startup)', startup, s => /net48/.test(s?.program ?? ''), { timeout: 15000 });
        const out = await run('F5');
        console.log(`      F5: ${JSON.stringify(out)}; Startup: ${JSON.stringify(startup())}`);
        check('Select Framework > net48: launch.json\'s Startup has the type mono and the net48 program', startup()?.type === 'mono' && /net48/.test(startup()?.program ?? ''), JSON.stringify(startup()));
        check('Select Framework > net48: F5 runs the program under Mono in the debugger', !!out?.mono && out?.debuggerAttached === true, JSON.stringify(out));
        check('Select Framework > net48: MARKER reaches it', out?.marker === 'from-profile', JSON.stringify(out));
    });
} finally {
    await app.close();
}
