// #60, docs/run-and-debug.md ".NET Framework projects on Linux and macOS": Ctrl+F5 on a net48 project in Microsoft's VS Code with Mono
// installed and Mono Debug not installed. Microsoft unpublished Mono Debug from the Marketplace, so the install by ID fails there and the
// extension downloads the pinned 0.16.3 from Open VSX (src/services/debug/monoDebug.ts):
// - Ctrl+F5 offers "Install ms-vscode.mono-debug"
// - pressing it shows "Downloading Mono Debug 0.16.3 from Open VSX...", then ms-vscode.mono-debug 0.16.3 is in the run's extensions
//   folder and in the Extensions view (@installed)
// - the program starts under Mono without another Ctrl+F5
// Linux only, needs `mono` and Microsoft's VS Code (CODE_EXECUTABLE; Code - OSS may find Mono Debug by ID in its Open VSX gallery, which is
// not the path this check is about). Needs open-vsx.org.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, settle, check, part, expandPath, contextMenu, runCommand, sh, screenshotFailure, waitForToast, quickInput,
} from './lib.mjs';

if (process.platform !== 'linux') {
    console.log('SKIP  check-net-framework-mono-install.mjs runs on Linux only (Mono)');
    process.exit(0);
}
if (!process.env.CODE_EXECUTABLE) {
    console.log('SKIP  check-net-framework-mono-install.mjs needs Microsoft\'s VS Code (CODE_EXECUTABLE, node ci-download-vscode.mjs)');
    process.exit(0);
}
try { execFileSync('mono', ['--version'], { stdio: 'ignore' }); } catch {
    if (process.env.CI) { console.log('FAIL  mono is not on the PATH'); process.exit(1); }
    console.log('SKIP  check-net-framework-mono-install.mjs needs Mono (`mono` on the PATH)');
    process.exit(0);
}

const ws = prepareFixture('net-framework', { 'shinobi.debug.console': 'internalConsole' });
rmSync(join(ws.folder, 'NetFramework.sln'));
const started = join(ws.folder, 'started.json');
writeFileSync(join(ws.folder, 'Legacy.App/Program.cs'), `using System;
using System.Diagnostics;
using System.IO;

class Program
{
    static void Main(string[] args)
    {
        File.WriteAllText(@"${started}", "{\\"mono\\": " + (Type.GetType("Mono.Runtime") != null ? "true" : "false")
            + ", \\"debuggerAttached\\": " + (Debugger.IsAttached ? "true" : "false") + "}");
    }
}
`);
console.log(await sh(ws, 'dotnet restore NetFramework.slnx --disable-build-servers').then(out => /error/i.test(out) ? out : 'restored'));

// No monoDebug: the run's extensions folder has no Mono Debug
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const until = async (fn, seconds) => {
        for (let i = 0; i < seconds * 2; i++) { if (await fn().catch(() => false)) return true; await win.waitForTimeout(500); }
        return false;
    };
    const info = () => { try { return JSON.parse(readFileSync(started, 'utf8')); } catch { return undefined; } };
    const monoDebugFolder = () => readdirSync(join(ws.work, 'extensions')).find(name => name.startsWith('ms-vscode.mono-debug-'));
    const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());
    check('Mono Debug is not installed at the start', !monoDebugFolder(), monoDebugFolder());

    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['NetFramework']);
    await contextMenu(win, tree, 'Legacy.App', ['Set as Startup Project']);
    const status = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    await until(async () => /Legacy\.App/.test(await status.innerText({ timeout: 1000 })), 30);

    await part('Ctrl+F5 offers Mono Debug, Install downloads it from Open VSX and the program starts', async () => {
        // Ctrl+F5 (the extension's Start Without Debugging; VS Code's own Run Without Debugging would only say that the type mono is
        // unknown) with the focus in Program.cs's editor: a key pressed in the Solution Explorer's webview does not reach VS Code
        await win.keyboard.press('Escape');
        await win.locator('.part.editor').first().click({ position: { x: 300, y: 300 } }).catch(() => {});
        await win.keyboard.press('Control+p');
        await quickInput(win);
        await win.keyboard.type('Legacy.App/Program.cs');
        await until(async () => await win.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'Program.cs' }).count() > 0, 15);
        await win.keyboard.press('Enter');
        const editor = win.locator('.editor-group-container.active .monaco-editor').first();
        await until(async () => await editor.isVisible(), 15);
        const focused = () => win.evaluate(() => !!document.activeElement?.closest('.editor-group-container.active .monaco-editor'));
        for (let i = 0; i < 10 && !await focused(); i++) {
            await editor.locator('.view-lines').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
            await until(focused, 1);
        }
        await win.keyboard.press('Control+F5');
        const offer = await waitForToast(win, /needs the Mono Debug extension \(ms-vscode\.mono-debug\)/, 240);
        check('Ctrl+F5 on net48 offers the Mono Debug extension', !!offer, await toastText());
        const button = offer?.getByRole('button', { name: 'Install ms-vscode.mono-debug' });
        check('with the button Install ms-vscode.mono-debug', !!button && await button.count() === 1, await toastText());
        await button?.click();
        const progress = await waitForToast(win, /Downloading Mono Debug 0\.16\.3 from Open VSX/, 120);
        check('it says "Downloading Mono Debug 0.16.3 from Open VSX..."', !!progress, await toastText());
        check('Mono Debug 0.16.3 is installed into the extensions folder', await until(async () => /^ms-vscode\.mono-debug-0\.16\.3/.test(monoDebugFolder() ?? ''), 180), monoDebugFolder());
        const out = await until(async () => !!info(), 240) ? info() : undefined;
        if (!out) await screenshotFailure(win);
        check('the program starts under Mono without another Ctrl+F5', !!out?.mono, JSON.stringify(out) + ' ' + await toastText());
        check('without a debugger', out?.debuggerAttached === false, JSON.stringify(out));
    });

    await part('Mono Debug is in the Extensions view', async () => {
        await runCommand(win, 'Extensions: Show Installed Extensions');
        const search = win.locator('.extensions-viewlet .suggest-input-container .view-lines');
        await until(async () => await search.isVisible(), 30);
        await win.keyboard.press('Control+a');
        await win.keyboard.type('@installed mono-debug');
        const row = win.locator('.extensions-viewlet .extension-list-item').filter({ hasText: 'Mono Debug' });
        check('the Extensions view lists Mono Debug as installed', await until(async () => await row.count() > 0, 30),
            JSON.stringify(await win.locator('.extensions-viewlet .extension-list-item').allInnerTexts()));
    });
} finally {
    await app.close();
}
if (existsSync(started)) rmSync(started);
