// docs/error-list.md, "Where the entries come from", for F#: an F# project (FsLive.sln, net10.0) whose build warns FS0020 in Lib.fs (line 4)
// and FS0025 in Other.fs (never opened).
// - Without an F# language server (no Ionide in the profile; the C# extension is there): the build's entries of the open Lib.fs stay when the
//   warning is fixed in the editor, saved and the file closed (nothing reports on it live); the next build takes it off.
// - With Ionide (Ionide.Ionide-fsharp, installed into the test profile with the CLI of the VS Code under test): its live results replace the
//   build's for the open Lib.fs, so the fixed warning leaves without a build and does not come back when the file is closed.
// Other.fs keeps the build's FS0025 throughout.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, installExtension, openSolutionExplorer, settle, check, part, runCommand, tempRoot, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

/** A fresh copy of the F# solution in the temp folder */
function prepareFsharp() {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-fs-'));
    const folder = join(work, 'FsLive');
    mkdirSync(join(folder, 'FsLive'), { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), '{}');
    writeFileSync(join(folder, 'FsLive/FsLive.fsproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>${tfm}</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <Compile Include="Lib.fs" />
    <Compile Include="Other.fs" />
  </ItemGroup>
</Project>
`);
    // FS0020 on line 4: the result of `1 + 1` is ignored
    writeFileSync(join(folder, 'FsLive/Lib.fs'), 'module FsLive.Lib\n\nlet f () =\n    1 + 1\n    ()\n');
    // FS0025: incomplete match
    writeFileSync(join(folder, 'FsLive/Other.fs'), 'module FsLive.Other\n\nlet g x =\n    match x with\n    | 1 -> "one"\n');
    const dotnet = (...args) => execFileSync('dotnet', args, { cwd: folder, stdio: 'ignore' });
    dotnet('new', 'sln', '-n', 'FsLive', '--format', 'sln');
    dotnet('sln', 'FsLive.sln', 'add', 'FsLive/FsLive.fsproj');
    dotnet('restore', 'FsLive.sln');
    return { work, folder };
}

async function run(ws, { ionide }) {
    const { app, win } = await launch(ws, {
        csharp: true,
        // Only the compiler's diagnostics from Ionide (no analyzers that add infos of their own)
        userSettings: ionide ? { 'FSharp.unusedOpensAnalyzer': false, 'FSharp.unusedDeclarationsAnalyzer': false, 'FSharp.simplifyNameAnalyzer': false } : {},
    });
    const dll = join(ws.folder, `FsLive/bin/Debug/${tfm}/FsLive.dll`);
    const frameWith = async selector => {
        for (let i = 0; i < 60; i++) {
            for (const f of win.frames()) if (await f.locator(selector).count().catch(() => 0) > 0) return f;
            await win.waitForTimeout(500);
        }
        throw new Error(`no frame with ${selector}`);
    };
    const build = async () => {
        const before = existsSync(dll) ? statSync(dll).mtimeMs : 0;
        await win.keyboard.press('Control+Shift+b');
        for (let i = 0; i < 90 && (existsSync(dll) ? statSync(dll).mtimeMs : 0) === before; i++) await win.waitForTimeout(2000);
        await win.waitForTimeout(3000);
    };
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await build();
        await runCommand(win, 'Show Error List');
        const el = await frameWith('table tbody tr.row');
        const rows = async () => (await el.locator('tbody tr.row').allInnerTexts()).map(t => t.replace(/\s+/g, ' '));
        const lib = async () => (await rows()).filter(t => /Lib\.fs/.test(t));
        const other = async () => (await rows()).filter(t => /Other\.fs/.test(t) && /FS0025/.test(t));
        const waitFor = async (test, seconds) => { for (let i = 0; i < seconds * 2 && !await test(); i++) await win.waitForTimeout(500); return test(); };

        check('after the build: FS0020 in Lib.fs and FS0025 in Other.fs', await waitFor(async () => (await lib()).some(t => /FS0020/.test(t)) && (await other()).length === 1, 60),
            JSON.stringify(await rows()));

        // Opened with a double-click on its row (Quick Open picked .vscode/settings.json on the Windows runner, before the search knew Lib.fs)
        await el.locator('tbody tr.row', { hasText: 'Lib.fs' }).dblclick();
        await win.locator('.tab.active', { hasText: 'Lib.fs' }).waitFor({ timeout: 15000 });
        await win.waitForTimeout(ionide ? 15000 : 8000); // deliberate: Lib.fs must stay listed while the language server reports on the opened file (nothing changes to wait for)
        check('opened: Lib.fs is still listed', (await lib()).length === 1, JSON.stringify(await rows()));

        // Fix it: delete line 4, `1 + 1`, not saved, no build
        await win.keyboard.press('Control+g');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('4');
        await win.waitForTimeout(500);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+Shift+k');
        if (ionide) {
            check('fixed in the open file: Ionide\'s live results replace the build\'s, FS0020 leaves without a build', await waitFor(async () => (await lib()).length === 0, 180),
                JSON.stringify(await rows()));
        } else {
            await win.waitForTimeout(8000); // deliberate: without a language server the build's FS0020 must stay (nothing changes to wait for)
            check('fixed in the open file, no F# language server: the build\'s FS0020 stays until the next build', (await lib()).length === 1, JSON.stringify(await rows()));
        }
        check('Other.fs (not open) keeps the build\'s FS0025', (await other()).length === 1, JSON.stringify(await rows()));

        await win.keyboard.press('Control+s');
        await win.waitForTimeout(1000);
        await runCommand(win, 'View: Close All Editors');
        await win.waitForTimeout(6000); // deliberate: what the list shows must not change once the file is closed (nothing to wait for)
        check(ionide ? 'saved and closed: FS0020 does not come back' : 'saved and closed: the build\'s FS0020 is still listed',
            (await lib()).length === (ionide ? 0 : 1), JSON.stringify(await rows()));

        await build();
        check('after the next build: only FS0025', await waitFor(async () => (await lib()).length === 0 && (await other()).length === 1, 60), JSON.stringify(await rows()));
    } finally { await app.close(); }
}

await part('without an F# language server', () => run(prepareFsharp(), { ionide: false }));
await part('with Ionide', async () => {
    const ws = prepareFsharp();
    await installExtension(ws, 'Ionide.Ionide-fsharp');
    await run(ws, { ionide: true });
});
