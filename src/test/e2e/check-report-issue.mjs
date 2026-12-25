// .NET: Report Issue... (docs/troubleshooting.md, "Report Issue..."): with the sample solution open, the command asks whether to replace
// the home folder with ~ (the run's own HOME, which holds the workspace, so the solution's path in the log names it), opens the report in
// an editor, and sends nothing until "Open Issue on GitHub". The URL VS Code would open is recorded in its main process (Electron's
// shell.openExternal replaced, no browser on any system): a new issue of the repository, label bug, whose body is the editor's text as the
// user left it (an edit with C#, & and # survives the link), with the versions, the SDKs, the solution and the log, and no home folder.
import { dirname } from 'node:path';
import { prepareWorkspace, isolateHome, launch, openSolutionExplorer, runCommand, check, part, modal, waitForToast, screenshotFailure } from './lib.mjs';
import { recordOpenedUrls, openedUrls } from './lib-refactor.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({});
// The home folder is the one above the workspace: paths of the solution in the log name it, as they do for a user's own projects
const home = isolateHome(ws, dirname(ws.folder));
const { app, win } = await launch(ws);
await recordOpenedUrls(app);
const EDIT = 'Edited in the check: C# & #1 = 100%';
try {
    await openSolutionExplorer(win);

    await part('the report is reviewed before anything is sent', async () => {
        await runCommand(win, '.NET: Report Issue...');
        // The home folder first: replace it with ~ (the question names it)
        const ask = await modal(win, 60);
        check('it asks whether to replace the home folder with ~', !!ask && ask.text.includes(home) && /Replace it with ~/.test(ask.text), ask?.text ?? 'no question');
        if (!ask) return;
        await ask.press('Replace with ~');

        // The report in an editor, and the question that sends it
        const review = await waitForToast(win, /Review the report in the editor/, 30);
        check('the review message says nothing is sent before "Open Issue on GitHub"', !!review);
        const editor = win.locator('.editor-instance .monaco-editor .view-lines').first();
        await checkEventually('the report opens in an editor, in the bug template\'s layout', async () => (await editor.innerText({ timeout: 1000 }).catch(() => '')).replace(/\u00a0/g, ' '),
            text => text.includes('What happened, and what you expected'), { timeout: 15000 });
        check('nothing was opened yet', (await openedUrls(app)).length === 0, JSON.stringify(await openedUrls(app)));

        // What the user writes into the editor is what the issue gets
        await editor.click();
        await win.keyboard.press('Control+Home');
        await win.keyboard.type(`${EDIT}\n`);
        await checkEventually('the edit is in the editor', async () => (await editor.innerText({ timeout: 1000 }).catch(() => '')).replace(/\u00a0/g, ' '),
            text => text.includes('Edited in the check'), { timeout: 10000 });

        if (!review) return;
        await review.hover();
        await review.getByRole('button', { name: 'Open Issue on GitHub' }).click();
        // VS Code asks before it opens a website that is not a trusted domain (Code - OSS has none): open
        const open = await modal(win, 5);
        if (open) await open.press(open.buttons.find(label => /^Open$/.test(label)) ?? 'Open');

        const { value: urls } = await checkEventually('Open Issue on GitHub opens one link', () => openedUrls(app), opened => opened.length === 1, { timeout: 15000 });
        const url = urls?.[0] ?? '';
        let parsed;
        try { parsed = new URL(url); } catch { parsed = undefined; }
        const body = parsed?.searchParams.get('body') ?? '';
        check('a new issue of the repository, labelled bug', parsed?.origin === 'https://github.com' && parsed.pathname === '/hempe/vscode-dot-studio/issues/new'
            && parsed.searchParams.get('labels') === 'bug', url.slice(0, 200));
        check('the body starts with the user\'s edit, C#, & and # intact', body.startsWith(EDIT), body.slice(0, 200));
        for (const [name, pattern] of [
            ['the editor and its version', /^- Editor: .+ \d+\.\d+/m],
            ['the extension\'s version', /^- Shinobi \.NET Studio: \d+\.\d+/m],
            ['the C# extension line', /^- C# extension: /m],
            ['the .NET SDKs', /^- \.NET SDKs \(`dotnet --list-sdks`\):\n```\n\d+\.\d+\.\d+/m],
            ['the SDK of the workspace', /^- \.NET SDK this workspace uses \(`dotnet --version`\): \d+\.\d+\.\d+/m],
            ['the OS', /^- OS: \S+/m],
            ['the solution\'s format and projects', /^- Solution: \.slnx?, \d+ projects?$/m],
            ['the log\'s newest lines', /\*\*Log\*\* \(the last \d+ lines[^\n]*\n\n```\n\d\d:\d\d:\d\d\.\d{3} \[(info|warn|error|debug|trace)\]/],
        ]) check(`the body has ${name}`, pattern.test(body), body.slice(0, 1200));
        // Windows: ~\AppData\... (the paths keep their backslashes; run 51750909277 failed on '~/')
        const tilde = body.search(/~[\\/]/);
        check('the home folder is replaced by ~', !body.toLowerCase().includes(home.toLowerCase()) && tilde >= 0,
            tilde >= 0 ? body.slice(Math.max(0, tilde - 200), tilde + 200) : body.slice(-1500));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
