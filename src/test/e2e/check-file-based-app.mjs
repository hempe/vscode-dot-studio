// docs/run-and-debug.md, "A single .cs file" (GitHub issue #170): F5 and Ctrl+F5 on a file-based app (.NET 10, `dotnet run app.cs`).
// - A folder with nothing but scripts/hello.cs (no solution, no project): opening the file activates the extension; the editor title's
//   Run menu offers Run C# File; F9 on `count++;` and F5 in the editor stop there (the C# extension's debugger, started in the file's
//   folder); F5 again continues and the program writes started.json (Debugger.IsAttached true, count 42, its working folder); Ctrl+F5
//   runs it with `dotnet run hello.cs` in a terminal, without the debugger. With a global.json that picks an SDK before 10 (when one is
//   installed), F5 says the file needs the .NET 10 SDK, names the SDK and the global.json, and starts nothing.
// - The sample solution with tools/report.cs next to its projects: Run C# File is offered for report.cs, not for Order.cs (a class of
//   Shop.Core) nor Shop.Web's Program.cs (top-level statements, but in a project's folder); Ctrl+F5 in report.cs runs report.cs, not the
//   startup project.
// One C# extension per window, for each one installed: Open VSX's (netcoredbg) always; Microsoft's (vsdbg) only in Microsoft's VS Code
// (CODE_EXECUTABLE; its debugger refuses Code - OSS). CHECK_CSHARP=open-vsx|ms runs one.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    launch, check, part, prepareWorkspace, runCommand, screenshotFailure, tempRoot, toasts, waitForToast, clearToasts, waitForJsonFile,
    appFramework, extensionsHome, key, samePath,
} from './lib.mjs';
import { cursorAt } from './lib-refactor.mjs';

const tfm = appFramework();

/** The program: writes started.json into its working folder (whether a debugger is attached, the counter after the breakpoint's line) */
const program = name => `#:property TargetFramework=${tfm}
using System.Diagnostics;

var count = 41;
count++;
var cwd = Environment.CurrentDirectory.Replace("\\\\", "\\\\\\\\");
File.WriteAllText("${name}.json", $"{{\\"attached\\": {(Debugger.IsAttached ? "true" : "false")}, \\"count\\": {count}, \\"cwd\\": \\"{cwd}\\"}}");
Console.WriteLine("${name.toUpperCase()}-DONE");
`;

const installed = (folder, prefix) => existsSync(join(extensionsHome, folder, 'extensions'))
    && readdirSync(join(extensionsHome, folder, 'extensions')).some(name => name.startsWith(prefix));
const debuggers = [
    ...(installed('.vscode-oss', 'muhammad-sammy.csharp-') ? [['open-vsx', { csharp: 'open-vsx' }]] : []),
    ...(process.env.CODE_EXECUTABLE && installed('.vscode', 'ms-dotnettools.csharp-') ? [['ms', { csharp: true, microsoftOnly: true }]] : []),
].filter(([name]) => !process.env.CHECK_CSHARP || process.env.CHECK_CSHARP === name);
if (debuggers.length === 0) console.log('      no C# extension to debug with (node ci-install-csharp.mjs open-vsx); only the solution part runs');

/** The editor title's Run menu offers Run C# File (the context key shinobi.fileBasedApp); waits up to `seconds` for `wanted` */
async function runFileOffered(win, wanted, seconds = 20) {
    const action = win.locator('.editor-group-container.active .editor-actions [aria-label*="Run C# File"]');
    let offered = false;
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        offered = await action.count() > 0;
        if (offered === wanted) break;
        await win.waitForTimeout(250); // deliberate: the pause of the polling loop
    }
    return offered;
}

/**
 * Presses a start key (F5, Ctrl+F5) with the keyboard focus in the active editor's text: our key bindings need `editorTextFocus`, and
 * without it VS Code's own F5 starts the `Startup` entry (Windows CI run 51730580982: "coreclr is not supported" after the context key
 * was set). Says what had the focus when it was not the editor, then clicks into the editor and waits until it has it.
 */
/**
 * F9 on the cursor's line, until the editor shows the breakpoint: Windows CI once ran hello.cs to its end under vsdbg without stopping
 * (run 51750909277; the same check passed on its own branch): the F9 had set none. A second F9 only when the first one set nothing.
 */
async function toggleBreakpoint(win, what) {
    const glyph = win.locator('.editor-group-container.active .monaco-editor .codicon-debug-breakpoint').first();
    const inEditor = () => win.evaluate(() => !!document.activeElement?.closest('.editor-group-container.active .monaco-editor')).catch(() => false);
    for (let attempt = 0; attempt < 2; attempt++) {
        // The keys in the editor, the cursor where it is (no click into the text): a webview took the focus after the file opened (Linux
        // CI run 52580225804: both F9 went to an IFRAME.webview, F5 then ran hello.cs to its end)
        for (let i = 0; i < 3 && !await inEditor(); i++) {
            console.log(`      the focus was not in the editor before F9 (${what}): back to the editor`);
            await runCommand(win, 'View: Focus Active Editor Group').catch(() => {});
        }
        await win.keyboard.press('F9');
        if (await glyph.waitFor({ timeout: 10000 }).then(() => true, () => false)) {
            return;
        }
        console.log(`      F9 set no breakpoint in ${what} (attempt ${attempt + 1})`);
    }
    console.log(`      no breakpoint in ${what}: F5 will not stop`);
}

async function pressInEditor(win, combo) {
    const focusedIn = () => win.evaluate(() => {
        const active = document.activeElement;
        if (active?.closest('.editor-group-container.active .monaco-editor')) return 'editor';
        return `${active?.tagName ?? 'none'}.${String(active?.className ?? '').slice(0, 60)} in ${active?.closest('[id]')?.id ?? '?'}`;
    }).catch(() => 'unknown');
    const before = await focusedIn();
    if (before !== 'editor') console.log(`      the focus was not in the editor before ${combo}: ${before}`);
    let inEditor = before === 'editor';
    for (const end = Date.now() + 15000; Date.now() < end && !inEditor;) {
        await win.locator('.editor-group-container.active .monaco-editor .view-line').last().click({ timeout: 2000 }).catch(() => {});
        inEditor = await focusedIn() === 'editor';
        if (!inEditor) await win.waitForTimeout(250); // deliberate: the pause of the polling loop
    }
    check(`the focus is in the editor for ${combo}`, inEditor, await focusedIn());
    await win.keyboard.press(key(combo));
}

/** Until the debugger stopped at a line of the editor (the toolbar's Continue and the stopped line) */
async function stopped(win, seconds) {
    const continueButton = win.locator('.debug-toolbar .codicon-debug-continue');
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        if (await continueButton.isVisible().catch(() => false) && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0) return true;
        await win.waitForTimeout(500); // deliberate: the pause of the polling loop
    }
    return false;
}

/** Until no debug session runs (the debug toolbar is gone) */
async function sessionEnded(win, seconds) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        if (!await win.locator('.debug-toolbar').isVisible().catch(() => false)) return true;
        await win.waitForTimeout(500); // deliberate: the pause of the polling loop
    }
    return false;
}

for (const [which, options] of debuggers) {
    await part(`a folder with one file-based app (${which})`, async () => {
        const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
        const folder = join(work, 'apps');
        mkdirSync(join(folder, 'scripts'), { recursive: true });
        mkdirSync(join(folder, '.vscode'), { recursive: true });
        writeFileSync(join(folder, '.vscode', 'settings.json'), '{}');
        writeFileSync(join(folder, 'scripts', 'hello.cs'), program('started'));
        const ws = { work, folder };
        const scripts = realpathSync(join(folder, 'scripts'));
        const startedFile = join(folder, 'scripts', 'started.json');

        const { app, win } = await launch(ws, { ...options, args: ['--password-store=basic'] });
        try {
            await cursorAt(win, ws, 'scripts/hello.cs', 'count++;');
            check(`${which}: the editor title's Run menu offers Run C# File for hello.cs`, await runFileOffered(win, true, 60));
            await toggleBreakpoint(win, 'hello.cs');

            // F5 in the editor: build, then the C# extension's debugger stops at the breakpoint (the first build restores: minutes)
            await pressInEditor(win, 'F5');
            const paused = await stopped(win, 240);
            if (!paused) await screenshotFailure(win);
            check(`${which}: F5 in hello.cs stops at its breakpoint`, paused, JSON.stringify(await toasts(win)));
            if (paused) {
                await win.keyboard.press('F5'); // Continue
                const { ok, json, text } = await waitForJsonFile(startedFile, () => true, { seconds: 60 });
                check(`${which}: after Continue the program ran on, under the debugger`, ok && json.attached === true && json.count === 42, text);
                check(`${which}: in the file's folder`, ok && samePath(realpathSync(json.cwd), scripts), text);
                check(`${which}: and the session ends with the program`, await sessionEnded(win, 60));
            } else {
                await runCommand(win, 'Debug: Stop').catch(() => {});
            }

            // Ctrl+F5: dotnet run hello.cs in a terminal, no debugger
            rmSync(startedFile, { force: true });
            await cursorAt(win, ws, 'scripts/hello.cs', 'var count');
            await pressInEditor(win, 'Control+F5');
            const run = await waitForJsonFile(startedFile, () => true, { seconds: 180 });
            check(`${which}: Ctrl+F5 runs hello.cs without the debugger`, run.ok && run.json.attached === false && run.json.count === 42, run.text);
            check(`${which}: in the file's folder too`, run.ok && samePath(realpathSync(run.json.cwd), scripts), run.text);
            check(`${which}: and starts no debug session`, !await win.locator('.debug-toolbar').isVisible().catch(() => false));

            // An SDK before 10, chosen by global.json: said plainly, nothing starts
            const old = execFileSync('dotnet', ['--list-sdks'], { encoding: 'utf8', cwd: work }).split(/\r?\n/)
                .map(line => line.split(' ')[0]).filter(version => /^\d+\./.test(version) && Number(version.split('.')[0]) < 10).pop();
            if (!old) {
                console.log('      no SDK before 10 installed: the old-SDK message is not checked here (unit tests cover it)');
            } else {
                writeFileSync(join(folder, 'global.json'), JSON.stringify({ sdk: { version: old, rollForward: 'disable' } }));
                rmSync(startedFile, { force: true });
                await clearToasts(win);
                await cursorAt(win, ws, 'scripts/hello.cs', 'var count');
                await pressInEditor(win, 'F5');
                const toast = await waitForToast(win, /needs the \.NET 10 SDK or later/, 60);
                const said = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
                check(`${which}: with global.json on SDK ${old}, F5 says hello.cs needs the .NET 10 SDK, with the SDK and the global.json`,
                    !!toast && said.includes(old) && said.includes('global.json'), JSON.stringify(await toasts(win)));
                check(`${which}: and starts nothing`, !existsSync(startedFile) && !await win.locator('.debug-toolbar').isVisible().catch(() => false));
                rmSync(join(folder, 'global.json'));
            }
        } finally {
            await app.close();
        }
    });
}

await part('a file opened in a window without a folder', async () => {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const loose = join(work, 'loose');
    mkdirSync(loose, { recursive: true });
    const file = join(loose, 'single.cs');
    writeFileSync(file, program('single'));
    const marker = join(loose, 'single.json');
    // With the first C# extension found (F5 there builds through a task the extension writes itself: VS Code starts a task's process
    // only in the home folder in a window without a folder)
    const [which, options] = debuggers[0] ?? ['none', {}];
    const { app, win } = await launch({ work, folder: null }, { ...options, args: ['--password-store=basic', file] });
    try {
        check('the file alone (as `code single.cs` opens it): Run C# File', await runFileOffered(win, true, 60));
        await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
        await pressInEditor(win, 'Control+F5');
        const run = await waitForJsonFile(marker, () => true, { seconds: 180 });
        if (!run.ok) await screenshotFailure(win);
        check('Ctrl+F5 runs it in its folder', run.ok && run.json.attached === false && samePath(realpathSync(run.json.cwd), realpathSync(loose)),
            `${run.text} ${JSON.stringify(await toasts(win))}`);

        if (which !== 'none') {
            rmSync(marker, { force: true });
            // F9 on count++; (a click on its line puts the cursor there: after Ctrl+F5's terminal, Ctrl+G once lost the 5 to the
            // editor), then F5 in the editor
            await win.locator('.editor-group-container.active .monaco-editor .view-line', { hasText: /^count\+\+;$/ }).first().click({ timeout: 10000 });
            let onLine = false;
            for (const end = Date.now() + 10000; Date.now() < end && !onLine;) {
                onLine = /Ln 5,/.test(await win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => ''));
                if (!onLine) await win.waitForTimeout(250); // deliberate: the pause of the polling loop
            }
            check(`${which}: the cursor is on count++; (line 5)`, onLine);
            await toggleBreakpoint(win, 'the file');
            await pressInEditor(win, 'F5');
            const paused = await stopped(win, 240);
            if (!paused) await screenshotFailure(win);
            check(`${which}: F5 there stops at its breakpoint`, paused, JSON.stringify(await toasts(win)));
            if (paused) {
                await win.keyboard.press('F5');
                const debugged = await waitForJsonFile(marker, () => true, { seconds: 60 });
                check(`${which}: and runs on under the debugger, in its folder`, debugged.ok && debugged.json.attached === true
                    && samePath(realpathSync(debugged.json.cwd), realpathSync(loose)), debugged.text);
                await sessionEnded(win, 60);
            } else {
                await runCommand(win, 'Debug: Stop').catch(() => {});
            }
        }
    } finally {
        await app.close();
    }
});

await part('a file-based app next to a solution', async () => {
    const ws = prepareWorkspace({}, { 'tools/report.cs': program('report'), 'tools/broken.cs': 'var x = 1\nConsole.WriteLine(x);\n' });
    const reportFile = join(ws.folder, 'tools', 'report.json');
    const { app, win } = await launch(ws);
    try {
        // Each project file comes after report.cs, so the menu entry has to go away (not merely not be there yet)
        await cursorAt(win, ws, 'tools/report.cs', 'var count');
        check('tools/report.cs (no project): Run C# File', await runFileOffered(win, true, 60));
        await cursorAt(win, ws, 'src/Shop.Core/Orders/Order.cs', 'class Order');
        check('Order.cs (a class of Shop.Core): no Run C# File', !await runFileOffered(win, false, 20));
        await cursorAt(win, ws, 'tools/report.cs', 'var count');
        check('back in report.cs: Run C# File again', await runFileOffered(win, true, 20));
        await cursorAt(win, ws, 'src/Shop.Web/Program.cs', 'var builder');
        check('Shop.Web\'s Program.cs (top-level statements in a project): no Run C# File', !await runFileOffered(win, false, 20));
        await cursorAt(win, ws, 'tools/report.cs', 'var count');
        check('report.cs once more before Ctrl+F5', await runFileOffered(win, true, 20));

        await pressInEditor(win, 'Control+F5');
        const run = await waitForJsonFile(reportFile, () => true, { seconds: 180 });
        check('Ctrl+F5 in report.cs runs report.cs, not the startup project', run.ok && run.json.count === 42, run.text);
        check('in its own folder', run.ok && samePath(realpathSync(run.json.cwd), realpathSync(join(ws.folder, 'tools'))), run.text);
        check('and starts no debug session', !await win.locator('.debug-toolbar').isVisible().catch(() => false));
        if (!run.ok) await screenshotFailure(win);

        // A build error: F5 starts nothing, says so, and the error is in the Problems panel
        await clearToasts(win);
        await cursorAt(win, ws, 'tools/broken.cs', 'var x');
        // F5 is ours once the editor's context key is set (Windows CI pressed it before: VS Code's own F5 started the Startup entry)
        check('tools/broken.cs: Run C# File', await runFileOffered(win, true, 30));
        await pressInEditor(win, 'F5');
        const failed = await waitForToast(win, /broken\.cs was not started, its build failed/, 180);
        if (!failed) await screenshotFailure(win);
        check('F5 on a file that does not build says so and starts nothing', !!failed && !await win.locator('.debug-toolbar').isVisible().catch(() => false),
            JSON.stringify(await toasts(win)));
        await runCommand(win, 'View: Focus Problems (Errors, Warnings, Infos)');
        let problems = '';
        for (const end = Date.now() + 30000; Date.now() < end && !/CS100[23]/.test(problems);) {
            problems = await win.locator('.markers-panel').innerText({ timeout: 1000 }).catch(() => '');
            if (!/CS100[23]/.test(problems)) await win.waitForTimeout(500); // deliberate: the pause of the polling loop
        }
        check('and the Problems panel lists its syntax error', /CS100[23]/.test(problems), problems.slice(0, 300));
    } finally {
        await app.close();
    }
});
