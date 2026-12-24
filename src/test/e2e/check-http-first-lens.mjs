// docs/http-files.md, issue #182: a .http file shows its "Send request" lenses also when the focus leaves its editor right after it
// opened (in the 1.9 screenshot chain: Quick Open, then at once a command from the Command Palette; in about half of the runs the file
// had no lenses until it was opened again). VS Code asks a file for its lenses about 0.4 s after its editor opens and gets the focus,
// and drops that question when the editor loses the focus before; the extension then has it ask again. Each round is a fresh window
// with two .http files opened one after the other: the first (its opening also loads the .http client's code, whose late start had VS
// Code ask again by chance) and another one (the client loaded: without the fix, no lenses every time):
// - a solution workspace (the extension already active, the Solution Explorer shown before, as in the chain)
// - a folder without .NET: the .http file opened by Quick Open activates the extension (onLanguage:http)
// In both, as soon as the file's editor has the focus, the Command Palette opens (and stays open); the lenses must show within 15 s.
// ROUNDS=<n> (default 3) repeats both. PW_EXTENSION_PATH=<folder> runs another build of the extension (to compare with one without the fix).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, check, part, openSolutionExplorer, runCommand, quickInput, pickQuick, screenshotFailure, tempRoot } from './lib.mjs';

const rounds = Number(process.env.ROUNDS ?? 3);
const LENS_SECONDS = 15;
const requests = 'GET http://localhost:5000/todos\n\n###\n\nPOST http://localhost:5000/todos\nContent-Type: application/json\n\n{"title": "a"}\n';

/** Opens `name` by Quick Open, takes the focus from its editor at once and waits (with a deadline) for its lenses: the seconds, or undefined */
async function lensesAfterQuickBlur(win, name) {
    await win.keyboard.press('Control+p');
    if (!await quickInput(win)) throw new Error('Quick Open did not open');
    await win.keyboard.type(name);
    await pickQuick(win, new RegExp(`^${name.replace(/\./g, '\\.')}\\b`));
    // the file's editor has the focus: VS Code's lens question is pending now
    await win.locator('.editor-group-container.active .monaco-editor.focused').waitFor({ timeout: 15000 });
    await win.keyboard.press('Control+Shift+p');
    const started = Date.now();
    const away = await quickInput(win, 5) && await win.locator('.monaco-editor.focused').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);
    check(`${name}: the focus moved to the Command Palette`, away);
    const lens = win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
    const shown = await lens.first().waitFor({ timeout: LENS_SECONDS * 1000 }).then(() => true, () => false);
    return shown ? (Date.now() - started) / 1000 : undefined;
}

/** One window: `names` opened one after the other (each closed before the next), each left for the Command Palette right away */
async function round(label, ws, names, prepare) {
    const { app, win } = await launch(ws, process.env.PW_EXTENSION_PATH ? { extensionPath: process.env.PW_EXTENSION_PATH } : {});
    try {
        await prepare?.(win);
        for (const [index, name] of names.entries()) {
            const seconds = await lensesAfterQuickBlur(win, name);
            const which = index === 0 ? 'the first .http file (its opening loads the client)' : 'another .http file (the client loaded)';
            console.log(`      ${label}, ${name}: ${seconds === undefined ? 'no lenses' : `lenses after ${seconds.toFixed(1)} s`}`);
            check(`${label}: ${which} shows its "Send request" lenses, the focus elsewhere`, seconds !== undefined, `none within ${LENS_SECONDS} s`);
            if (seconds === undefined) await screenshotFailure(win);
            await win.keyboard.press('Escape');
            await runCommand(win, 'View: Close All Editors');
            await win.locator('.tabs-container .tab').first().waitFor({ state: 'detached', timeout: 10000 });
        }
    } finally {
        await app.close();
    }
}

for (let i = 1; i <= rounds; i++) {
    await part(`round ${i}: a solution workspace, the extension active`, async () => {
        const ws = prepareFixture('endpoints', {}, { 'TodoApi/Requests/first.http': requests, 'TodoApi/Requests/second.http': requests });
        // the Solution Explorer's rows: the extension is active before the .http file opens
        await round(`round ${i}, solution`, ws, ['first.http', 'second.http'], win => openSolutionExplorer(win));
    });
    await part(`round ${i}: a folder without .NET`, async () => {
        const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
        const folder = join(work, 'NoDotnet');
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, 'notes.http'), requests);
        writeFileSync(join(folder, 'more.http'), requests);
        await round(`round ${i}, no .NET`, { work, folder }, ['notes.http', 'more.http']);
    });
}
