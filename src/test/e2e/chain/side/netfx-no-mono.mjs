// Side tour S-netfx-no-mono: Ctrl+F5 on a net48 project in Microsoft's VS Code with Mono installed and Mono Debug NOT installed
// (check-net-framework-mono-install.mjs, #60, docs/run-and-debug.md ".NET Framework projects on Linux and macOS"). Microsoft unpublished
// Mono Debug from the Marketplace, so the extension downloads the pinned 0.16.3 from Open VSX (src/services/debug/monoDebug.ts): Ctrl+F5
// offers "Install ms-vscode.mono-debug", pressing it shows "Downloading Mono Debug 0.16.3 from Open VSX...", the extension lands in the
// run's extensions folder and the Extensions view, and the program starts under Mono without another Ctrl+F5.
// Linux only (Mono), needs `mono` and Microsoft's VS Code (CODE_EXECUTABLE: Code - OSS may find Mono Debug by ID in its Open VSX gallery,
// which is not the path this is about), and open-vsx.org. On src/__fixtures__/net-framework (the .slnx), launched without monoDebug.
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { json, recorded, runIn } from '../steps-lib.mjs';
import { writeFiles } from '../helpers/p7.mjs';
import { focusFile, jsonFile, startupLegacyApp } from '../helpers/p7-netfx.mjs';

const PROGRAM = started => `using System;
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
`;
/** ms-vscode.mono-debug-* in the run's extensions folder, or undefined */
const monoDebugFolder = ctx => {
    const dir = join(ctx.ws.work, 'extensions');
    return existsSync(dir) ? readdirSync(dir).find(name => name.startsWith('ms-vscode.mono-debug-')) : undefined;
};

export default {
    id: 'S-netfx-no-mono', title: '.NET Framework without Mono Debug', from: 'fixture:net-framework',
    fixture: { folder: 'NetFramework', rename: { 'NetFramework.sln': null }, settings: { 'shinobi.debug.console': 'internalConsole' } },
    only: ['linux'], needs: ['mono', 'env:CODE_EXECUTABLE'],
    leaves: 'NetFramework with Mono Debug installed into the run\'s extensions folder',
    // No monoDebug: the run's extensions folder has no Mono Debug
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-netfx-no-mono.1', title: 'Ctrl+F5 on net48 offers Mono Debug; Install downloads 0.16.3 from Open VSX and the program starts under Mono', budget: 900,
            tour: {
                do: 'Legacy.App as the startup project; **Ctrl+F5** in Program.cs; click **Install ms-vscode.mono-debug**.',
                expect: 'The offer "needs the Mono Debug extension (ms-vscode.mono-debug)"; "Downloading Mono Debug 0.16.3 from Open VSX..."; the extension is installed and the program runs under Mono without a debugger.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const started = ctx.at('started.json');
                ctx.record('not-installed', !monoDebugFolder(ctx), monoDebugFolder(ctx));
                await writeFiles(ctx, { 'Legacy.App/Program.cs': PROGRAM(started) });
                const restored = await runIn(ctx, 'dotnet', ['restore', 'NetFramework.slnx', '--disable-build-servers'], { seconds: 300 });
                if (restored.code !== 0) ctx.note(`dotnet restore: ${restored.out.slice(-600)}`);
                await startupLegacyApp(ctx);
                const status = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                await ctx.waitFor(async () => /Legacy\.App/.test(await status.innerText({ timeout: 1000 })), 30);
                const toastText = async () => json(await win.locator('.notification-toast').allInnerTexts());
                // Ctrl+F5 (the extension's Start Without Debugging) with the focus in Program.cs's editor
                await focusFile(ctx, 'Legacy.App/Program.cs');
                await win.keyboard.press('Control+F5');
                const offer = await L.waitForToast(win, /needs the Mono Debug extension \(ms-vscode\.mono-debug\)/, 240);
                ctx.record('offers', !!offer, await toastText());
                const button = offer?.getByRole('button', { name: 'Install ms-vscode.mono-debug' });
                ctx.record('install-button', !!button && await button.count() === 1, await toastText());
                await button?.click();
                const progress = await L.waitForToast(win, /Downloading Mono Debug 0\.16\.3 from Open VSX/, 120);
                ctx.record('downloading', !!progress, await toastText());
                ctx.record('installed', await ctx.waitFor(() => /^ms-vscode\.mono-debug-0\.16\.3/.test(monoDebugFolder(ctx) ?? ''), 180, 1000), monoDebugFolder(ctx));
                await ctx.waitFor(() => !!jsonFile(started), 240, 1000);
                const out = jsonFile(started);
                ctx.record('starts-under-mono', !!out?.mono, `${json(out)} ${await toastText()}`);
                ctx.record('no-debugger', out?.debuggerAttached === false, json(out));
            },
            expect: recorded(['not-installed', 'offers', 'install-button', 'downloading', 'installed', 'starts-under-mono', 'no-debugger']),
        },
        {
            id: 'S-netfx-no-mono.2', title: 'The Extensions view lists Mono Debug as installed', budget: 120,
            tour: { do: '**Extensions: Show Installed Extensions**; search `@installed mono-debug`.', expect: 'Mono Debug is listed.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { win, L } = ctx;
                await L.runCommand(win, 'Extensions: Show Installed Extensions');
                const search = win.locator('.extensions-viewlet .suggest-input-container .view-lines');
                await ctx.waitFor(async () => await search.isVisible(), 30);
                await win.keyboard.press('Control+a');
                await win.keyboard.type('@installed mono-debug');
                const row = win.locator('.extensions-viewlet .extension-list-item').filter({ hasText: 'Mono Debug' });
                ctx.record('listed', await ctx.waitFor(async () => await row.count() > 0, 30), json(await win.locator('.extensions-viewlet .extension-list-item').allInnerTexts()));
            },
            expect: recorded(['listed']),
        },
    ],
};
