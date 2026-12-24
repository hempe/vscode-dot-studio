// docs/run-and-debug.md, ".NET Framework projects on Windows" (GitHub issue #134): F5 on an SDK-style net48 exe with the `clr` debugger of
// Microsoft's C# extension, which debugs x64 processes only. On a copy of src/__fixtures__/net-framework (the .slnx; the .sln deleted) whose
// Legacy.App writes IntPtr.Size to size.txt (after Native.Open(), which opens an SQLite database in the native-packages parts) and has a
// breakpoint on the next line; the project file is rewritten between the parts, the startup project is chosen once:
// - as it is (no PlatformTarget, no Prefer32Bit: Any CPU, the SDK's Prefer32Bit false): launch.json's Startup has the type clr, F5 stops at
//   the breakpoint in a 64-bit process
// - <PlatformTarget>x64</PlatformTarget>: F5 stops at the breakpoint
// - NuGet packages with native files (Microsoft.Data.Sqlite 9.0.0 with NETStandard.Library 2.0.3, which brings Microsoft.NETCore.Platforms:
//   the SDK then builds a .NET Framework exe for x86 by itself), nothing else changed: F5 stops at the breakpoint in a 64-bit process that
//   opened SQLite (the x64 native file), launch.json's Startup points at bin/Debug/net48/win-x64/Legacy.App.exe, the project file is as
//   the check wrote it; F5 again stops too; Ctrl+F5 runs the normal build (bin/Debug/net48/Legacy.App.exe, a 32-bit process)
// - <Prefer32Bit>true</Prefer32Bit> (Any CPU, a 32-bit process): no debug session, our message "Legacy.App.exe is built for Any CPU with
//   Prefer32Bit ..." instead of the debugger's "The .NET debugger can only debug x64 processes."
// - <PlatformTarget>x86</PlatformTarget>: no debug session, "Legacy.App.exe runs as a 32-bit (x86) process ..."
// Windows only with Microsoft's VS Code (CODE_EXECUTABLE: the clr debugger runs only there) and an x64 machine. Elsewhere only the part
// that holds there: Set as Startup Project writes a Startup of the type mono for net48 (F5 under Mono is check-net-framework-mono.mjs).
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch } from 'node:os';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, settle, check, part, expandPath, contextMenu, sh, waitForToast, clearToasts, screenshotFailure,
} from './lib.mjs';
import { writeFileWhenFree } from './files.mjs';
import { checkEventually } from './expect.mjs';

const windows = process.platform === 'win32';
const clr = windows && !!process.env.CODE_EXECUTABLE && arch() === 'x64';
if (windows && !clr) {
    console.log(`SKIP  check-net-framework-clr.mjs needs Microsoft's VS Code (CODE_EXECUTABLE, node ci-download-vscode.mjs) on x64 Windows (${arch()})`);
    process.exit(0);
}

const ws = prepareFixture('net-framework', { 'shinobi.debug.console': 'internalConsole' });
rmSync(join(ws.folder, 'NetFramework.sln'));
const project = join(ws.folder, 'Legacy.App/Legacy.App.csproj');
const sizeFile = join(ws.folder, 'size.txt');
const PROGRAM = `using System;
using System.IO;

class Program
{
    static void Main()
    {
        Native.Open();
        File.WriteAllText(@"${sizeFile}", IntPtr.Size.ToString());
        Console.WriteLine("SIZE " + IntPtr.Size);
    }
}
`;
const BREAKPOINT_LINE = PROGRAM.split('\n').findIndex(line => line.includes('Console.WriteLine')) + 1;
const NATIVE_NONE = 'static class Native { public static void Open() { } }\n';
const NATIVE_SQLITE = `static class Native
{
    public static void Open()
    {
        using (var connection = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=:memory:")) { connection.Open(); }
    }
}
`;
const SQLITE_PACKAGES = '\n    <PackageReference Include="Microsoft.Data.Sqlite" Version="9.0.0" />\n    <PackageReference Include="NETStandard.Library" Version="2.0.3" />';
const PROJECT = (properties, packages = '') => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net48</TargetFramework>
    <LangVersion>latest</LangVersion>${properties}
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />${packages}
  </ItemGroup>
</Project>
`;
writeFileSync(join(ws.folder, 'Legacy.App/Program.cs'), PROGRAM);
writeFileSync(join(ws.folder, 'Legacy.App/Native.cs'), NATIVE_NONE);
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
        const size = () => { try { return readFileSync(sizeFile, 'utf8').trim(); } catch { return undefined; } };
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

        /** Writes the project (`properties`, `packages`; `native`: Native.cs) when given, presses F5 and checks what `expect` says */
        const f5 = async (label, setup, expect) => {
            if (setup) {
                // Windows refuses the write while MSBuild or the language server has the file open (EBUSY on CI): retried for up to 30 s
                await writeFileWhenFree(join(ws.folder, 'Legacy.App/Native.cs'), setup.native ?? NATIVE_NONE);
                await writeFileWhenFree(project, PROJECT(setup.properties ?? '', setup.packages ?? ''));
            }
            // The saved project file makes the extension write Startup again: for a platform the user chose, F5 builds as it is
            if (expect.normalStartup) {
                await checkEventually(`${label}: launch.json's Startup points at the normal build again`, () => startup()?.program ?? '',
                    program => /bin\/Debug\/net48\/Legacy\.App\.exe$/.test(program), { timeout: 60000 });
            }
            rmSync(sizeFile, { force: true });
            await clearToasts(win);
            await focusProgram();
            await win.keyboard.press('F5');
            if (expect.stops) {
                const stopped = await waitFor(async () => await continueButton.isVisible() && await pausedLine() > 0, 300);
                if (!stopped) await screenshotFailure(win);
                const line = Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
                check(`${label}: F5 stops at the breakpoint (line ${BREAKPOINT_LINE})`, stopped && line === BREAKPOINT_LINE, `stopped ${stopped}, line ${line}; ${await messages()}`);
                check(`${label}: in a 64-bit process (IntPtr.Size 8)`, size() === '8', `size.txt: ${size()}`);
            } else {
                const toast = await waitForToast(win, expect.message, 300);
                if (!toast) await screenshotFailure(win);
                check(`${label}: F5 says ${expect.message}`, !!toast, await messages());
                check(`${label}: no debug session is left`, await waitFor(async () => !await toolbar.isVisible(), 30));
                const text = await messages();
                check(`${label}: not the debugger's own "can only debug x64 processes"`, !/can only debug x64/i.test(text), text);
            }
            await stopSession();
        };

        await part('Any CPU (the SDK\'s default)', () => f5('Any CPU', undefined, { stops: true }));
        await part('PlatformTarget x64', () => f5('x64', { properties: '\n    <PlatformTarget>x64</PlatformTarget>' }, { stops: true }));

        const written = PROJECT('', SQLITE_PACKAGES);
        await part('NuGet packages with native files (the SDK builds it for x86 by itself)', async () => {
            await f5('native packages', { packages: SQLITE_PACKAGES, native: NATIVE_SQLITE }, { stops: true });
            check('native packages: launch.json\'s Startup points at the x64 build (bin/Debug/net48/win-x64)',
                /bin\/Debug\/net48\/win-x64\/Legacy\.App\.exe$/.test(startup()?.program ?? ''), JSON.stringify(startup()));
            check('native packages: the x64 build is there', existsSync(join(ws.folder, 'Legacy.App/bin/Debug/net48/win-x64/Legacy.App.exe')));
            check('native packages: the project file is as the check wrote it', readFileSync(project, 'utf8') === written, readFileSync(project, 'utf8'));
        });
        await part('native packages: F5 again', () => f5('native packages, again', undefined, { stops: true }));
        await part('native packages: Ctrl+F5 runs the normal build', async () => {
            rmSync(sizeFile, { force: true });
            await clearToasts(win);
            await focusProgram();
            await win.keyboard.press('Control+F5');
            const ran = await waitFor(async () => size() !== undefined, 300);
            if (!ran) await screenshotFailure(win);
            check('Ctrl+F5: the normal build runs, a 32-bit process as the SDK built it (IntPtr.Size 4)', size() === '4', `size.txt: ${size()}; ${await messages()}`);
            check('Ctrl+F5: launch.json\'s Startup still points at the x64 build for F5', /win-x64\/Legacy\.App\.exe$/.test(startup()?.program ?? ''), JSON.stringify(startup()));
            await stopSession();
        });

        await part('Prefer32Bit true', () => f5('Prefer32Bit', { properties: '\n    <Prefer32Bit>true</Prefer32Bit>' }, { stops: false, normalStartup: true, message: /Legacy\.App\.exe is built for Any CPU with Prefer32Bit/ }));
        await part('PlatformTarget x86', () => f5('x86', { properties: '\n    <PlatformTarget>x86</PlatformTarget>' }, { stops: false, normalStartup: true, message: /Legacy\.App\.exe runs as a 32-bit \(x86\) process/ }));
    }
} finally {
    await app.close();
}
