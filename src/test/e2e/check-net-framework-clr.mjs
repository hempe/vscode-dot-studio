// docs/run-and-debug.md, ".NET Framework projects on Windows" (GitHub issue #134): F5 on an SDK-style net48 exe with the `clr` debugger of
// Microsoft's C# extension, which debugs x64 processes only. On a copy of src/__fixtures__/net-framework (the .slnx; the .sln deleted) whose
// Legacy.App prints IntPtr.Size, with a breakpoint on that line; the project file is rewritten between the parts (F5 builds it again):
// - as it is (no PlatformTarget, no Prefer32Bit: Any CPU, the SDK's Prefer32Bit false): launch.json's Startup has the type clr, F5 stops at
//   the breakpoint
// - <PlatformTarget>x64</PlatformTarget>: F5 stops at the breakpoint
// - <Prefer32Bit>true</Prefer32Bit> (Any CPU, a 32-bit process): no debug session, our message "Legacy.App.exe is built for Any CPU with
//   Prefer32Bit ..." instead of the debugger's "The .NET debugger can only debug x64 processes."
// - <PlatformTarget>x86</PlatformTarget>: no debug session, "Legacy.App.exe runs as a 32-bit (x86) process ..."
// Windows only with Microsoft's VS Code (CODE_EXECUTABLE: the clr debugger runs only there) and an x64 machine. Elsewhere only the part
// that holds there: Set as Startup Project writes a Startup of the type mono for net48 (F5 under Mono is check-net-framework-mono.mjs).
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch } from 'node:os';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, settle, check, part, expandPath, contextMenu, sh, waitForToast, clearToasts, screenshotFailure,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const windows = process.platform === 'win32';
const clr = windows && !!process.env.CODE_EXECUTABLE && arch() === 'x64';
if (windows && !clr) {
    console.log(`SKIP  check-net-framework-clr.mjs needs Microsoft's VS Code (CODE_EXECUTABLE, node ci-download-vscode.mjs) on x64 Windows (${arch()})`);
    process.exit(0);
}

const PROGRAM = `using System;

class Program
{
    static void Main()
    {
        var size = IntPtr.Size;
        Console.WriteLine("SIZE " + size);
    }
}
`;
const BREAKPOINT_LINE = PROGRAM.split('\n').findIndex(line => line.includes('Console.WriteLine')) + 1;
const PROJECT = properties => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net48</TargetFramework>
    <LangVersion>latest</LangVersion>${properties}
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
  </ItemGroup>
</Project>
`;

const ws = prepareFixture('net-framework', { 'shinobi.debug.console': 'internalConsole' });
rmSync(join(ws.folder, 'NetFramework.sln'));
const project = join(ws.folder, 'Legacy.App/Legacy.App.csproj');
writeFileSync(join(ws.folder, 'Legacy.App/Program.cs'), PROGRAM);
writeFileSync(project, PROJECT(''));
console.log(await sh(ws, 'dotnet restore NetFramework.slnx --disable-build-servers').then(out => /error/i.test(out) ? out : 'restored'));

// `csharp: true` written out: CI installs the C# extension for a check that has it (playwright-os.yml)
const { app, win } = await launch(ws, clr ? { csharp: true, microsoftOnly: true, args: ['--password-store=basic'] } : { args: ['--password-store=basic'] });
try {
    /** launch.json's Startup configuration (the extension writes it) */
    const startup = () => {
        try {
            const text = readFileSync(join(ws.folder, '.vscode/launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
            return JSON.parse(text).configurations.find(c => c.name === 'Startup');
        } catch { return undefined; }
    };
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['NetFramework']);
    await contextMenu(win, tree, 'Legacy.App', ['Set as Startup Project']);
    await checkEventually('(Set as Startup Project writes launch.json\'s Startup)', startup, Boolean, { timeout: 15000 });

    if (!clr) {
        await part('net48 outside Windows: the Startup configuration is Mono\'s', async () => {
            check('Set as Startup Project on net48: launch.json\'s Startup has the type mono, not clr', startup()?.type === 'mono', JSON.stringify(startup()));
            check('its program is Legacy.App.exe', /Legacy\.App\.exe$/.test(startup()?.program ?? ''), JSON.stringify(startup()));
        });
        console.log('SKIP  the clr parts (F5 with the clr debugger) need Windows and Microsoft\'s VS Code');
    } else {
        /** Waits for the condition with a deadline */
        const waitFor = async (condition, seconds) => {
            for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
                if (await condition().catch(() => false)) return true;
                await win.waitForTimeout(500); // deliberate: the pause of the polling loop
            }
            return false;
        };
        const toolbar = win.locator('.debug-toolbar');
        const continueButton = toolbar.locator('.codicon-debug-continue');
        const pausedLine = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count();
        const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
        const focused = () => win.evaluate(() => !!document.activeElement?.closest('.editor-group-container.active .monaco-editor'));
        /** Program.cs open with the cursor on the breakpoint's line and the focus in its editor (a key pressed in a webview is lost) */
        const focusProgram = async () => {
            await win.keyboard.press('Escape');
            await win.locator('.part.editor').first().click({ position: { x: 300, y: 300 } }).catch(() => {});
            await win.keyboard.press('Control+p');
            await win.keyboard.type('Legacy.App/Program.cs');
            await waitFor(async () => await win.locator('.quick-input-list .monaco-list-row').count() > 0, 10);
            await win.keyboard.press('Enter');
            await waitFor(async () => await editor().isVisible(), 15);
            for (const end = Date.now() + 10000; Date.now() < end && !await focused();) {
                await editor().locator('.view-lines').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
                await win.waitForTimeout(300); // deliberate: the pause of the polling loop
            }
            await win.keyboard.press('Control+g');
            await win.keyboard.type(String(BREAKPOINT_LINE));
            await win.keyboard.press('Enter');
        };
        /** The texts of the notifications and of a modal dialog: where the debugger's own error would show */
        const messages = async () => [
            ...await win.locator('.notification-toast').allInnerTexts().catch(() => []),
            ...await win.locator('.monaco-dialog-box').allInnerTexts().catch(() => []),
        ].join('\n').replace(/\s+/g, ' ');
        const stopSession = async () => {
            if (await toolbar.isVisible().catch(() => false)) await win.keyboard.press('Shift+F5');
            await waitFor(async () => !await toolbar.isVisible(), 30);
        };

        await part('the breakpoint', async () => {
            await focusProgram();
            const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
            if (await glyphs() === 0) await win.keyboard.press('F9');
            check(`a breakpoint on line ${BREAKPOINT_LINE} of Program.cs`, await waitFor(async () => await glyphs() > 0, 5));
            check('launch.json\'s Startup has the type clr', startup()?.type === 'clr', JSON.stringify(startup()));
        });

        /** F5 with the project's extra properties: whether the debugger stopped at the breakpoint, and the messages meanwhile */
        const f5 = async (label, properties, expect) => {
            writeFileSync(project, PROJECT(properties));
            await clearToasts(win);
            await focusProgram();
            await win.keyboard.press('F5');
            if (expect.stops) {
                const stopped = await waitFor(async () => await continueButton.isVisible() && await pausedLine() > 0, 240);
                if (!stopped) await screenshotFailure(win);
                const line = Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
                check(`${label}: F5 stops at the breakpoint (line ${BREAKPOINT_LINE})`, stopped && line === BREAKPOINT_LINE, `stopped ${stopped}, line ${line}; ${await messages()}`);
            } else {
                const toast = await waitForToast(win, expect.message, 240);
                if (!toast) await screenshotFailure(win);
                check(`${label}: F5 says ${expect.message}`, !!toast, await messages());
                check(`${label}: no debug session is left`, await waitFor(async () => !await toolbar.isVisible(), 30));
                const text = await messages();
                check(`${label}: not the debugger's own "can only debug x64 processes"`, !/can only debug x64/i.test(text), text);
            }
            await stopSession();
        };

        await part('Any CPU (the SDK\'s default)', () => f5('Any CPU', '', { stops: true }));
        await part('PlatformTarget x64', () => f5('x64', '\n    <PlatformTarget>x64</PlatformTarget>', { stops: true }));
        await part('Prefer32Bit true', () => f5('Prefer32Bit', '\n    <Prefer32Bit>true</Prefer32Bit>', { stops: false, message: /Legacy\.App\.exe is built for Any CPU with Prefer32Bit/ }));
        await part('PlatformTarget x86', () => f5('x86', '\n    <PlatformTarget>x86</PlatformTarget>', { stops: false, message: /Legacy\.App\.exe runs as a 32-bit \(x86\) process/ }));
    }
} finally {
    await app.close();
}
