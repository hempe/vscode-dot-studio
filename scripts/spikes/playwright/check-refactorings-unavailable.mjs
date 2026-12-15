// docs/manual-testing.md, "Refactorings in the editor": refactorings that cannot load. A copy of this extension whose two assemblies of
// the server extension (out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll, out/server-extension/Shinobi.Refactorings.dll) are
// renamed is started instead of the repository: the first Ctrl+. on a class shows the warning "The refactorings of Shinobi .NET Studio
// cannot run in the language server of ..." once; Ctrl+. still lists the server's own refactorings and none of ours; Report Issue opens a
// GitHub issue with the C# extension's version (Linux only: a stand-in xdg-open in PATH writes the URL to a file instead of opening a
// browser); the Solution Explorer keeps working. Needs the C# extension (csharp: true).
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part, repo, rows, toasts, expandPath, runCommand, modal } from './lib.mjs';
import { prepareRefactorings, waitForCSharp, cursorOnName, codeActions, codeActionsOnce, toastText } from './lib-refactor.mjs';

const ws = prepareRefactorings();

// The copy of the extension: directories linked (a junction on Windows needs no rights), files copied, out/server-extension copied with
// the assemblies renamed
const extension = join(ws.work, 'extension');
const link = (from, to) => statSync(from).isDirectory() ? symlinkSync(from, to, process.platform === 'win32' ? 'junction' : 'dir') : copyFileSync(from, to);
mkdirSync(join(extension, 'out'), { recursive: true });
for (const entry of readdirSync(repo)) {
    if (['out', '.git', '.claude'].includes(entry)) continue;
    link(join(repo, entry), join(extension, entry));
}
for (const entry of readdirSync(join(repo, 'out'))) {
    if (entry !== 'server-extension') link(join(repo, 'out', entry), join(extension, 'out', entry));
}
cpSync(join(repo, 'out/server-extension'), join(extension, 'out/server-extension'), { recursive: true });
for (const dll of ['out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll', 'out/server-extension/Shinobi.Refactorings.dll']) {
    renameSync(join(extension, dll), join(extension, `${dll}.off`));
}

// Report Issue calls xdg-open on Linux: a stand-in records the URL (no browser opens)
const opened = join(ws.work, 'opened.txt');
if (process.platform === 'linux') {
    const bin = join(ws.work, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$1" >> '${opened}'\n`);
    chmodSync(join(bin, 'xdg-open'), 0o755);
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.BROWSER = join(bin, 'xdg-open');
}

const WARNING = /The refactorings of Shinobi \.NET Studio cannot run in the language server/;
const OURS = /^(Extract superclass|Extract class|Extract members to partial class|Pull members up|Use base type where possible)/;
const { app, win } = await launch(ws, { csharp: true, extensionPath: extension, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    await part('warning', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
        // The server's own entries on a class: its Extract interface... and Extract base class...
        const items = await codeActions(win, /^Extract (interface|base class)\.\.\./, 15);
        await win.keyboard.press('Escape');
        check('Ctrl+. still lists the server\'s own refactorings', items.some(item => /^Extract (interface|base class)\.\.\./.test(item)), JSON.stringify(items));
        check('and none of ours', !items.some(item => OURS.test(item)), JSON.stringify(items));
        // The server refuses to activate a missing assembly (an error of its own, not "No handler found"): the warning shows for that too
        const warning = await toastText(win, WARNING, 20);
        check('the warning "cannot run in the language server of ..." shows', !!warning, JSON.stringify(await toasts(win)));
        if (warning) {
            check('it names the C# extension and its version', /language server of (ms-dotnettools|muhammad-sammy)\.csharp \d/.test(warning), warning);
            // more Ctrl+. on another class: no second warning. The toast goes into the notification centre after a while, so the
            // warnings are counted there (it lists the toasts too)
            await cursorOnName(win, ws, 'Zoo.Core/Animals/Cat.cs', 'public class Cat', 'Cat');
            await codeActionsOnce(win);
            await codeActionsOnce(win);
            await win.keyboard.press('Escape');
            await runCommand(win, 'Notifications: Show Notifications');
            await win.waitForTimeout(1500);
            const centre = win.locator('.notifications-center .notification-list-item').filter({ hasText: WARNING });
            const warnings = (await centre.allInnerTexts().catch(() => [])).map(text => text.replace(/\s+/g, ' ').trim());
            check('the warning shows once', warnings.length === 1, JSON.stringify(warnings));
            if (process.platform === 'linux' && warnings.length > 0) {
                await centre.first().hover();
                await centre.first().getByRole('button', { name: 'Report Issue' }).click();
                // VS Code asks before it opens a website that is not a trusted domain
                const ask = await modal(win, 10);
                if (ask && /open the external website/.test(ask.text)) await ask.press('Open');
                for (let i = 0; i < 20 && !existsSync(opened); i++) await win.waitForTimeout(500);
                const url = existsSync(opened) ? decodeURIComponent(readFileSync(opened, 'utf8')) : '';
                check('Report Issue opens a new GitHub issue with the C# extension\'s version', /github\.com\/hempe\/vscode-dot-studio\/issues\/new/.test(url) && /csharp \d+\.\d+/.test(url), url);
            }
            await runCommand(win, 'Notifications: Hide Notifications');
        }
    });

    await part('solution explorer', async () => {
        await expandPath(win, tree, ['Refactor']);
        const names = (await rows(tree)).map(row => row.name);
        check('the Solution Explorer still shows the solution', names.some(name => /Zoo\.Core/.test(name)) && names.some(name => /Zoo\.App/.test(name)), JSON.stringify(names));
    });
} finally {
    await app.close();
}
