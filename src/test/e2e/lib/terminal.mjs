// VS Code's terminals: their text (the DOM renderer), their whole buffer and how a task's command line starts.
import { runCommand } from './workbench.mjs';

// `dotnet` at the start of a command line in a task terminal: VS Code writes the program it resolved for a
// ProcessExecution('dotnet'), on Windows "C:\Program Files\dotnet\dotnet.EXE" (with a space), on Linux "dotnet"
export const DOTNET_IN_TERMINAL = String.raw`(?:[^\s*][^*\n]*?[\\/])?dotnet(?:\.[Ee][Xx][Ee])?`;

/** The text of the visible terminal (the DOM renderer: terminal.integrated.gpuAcceleration off). Not the sticky scroll bar
 *  (.terminal-sticky-scroll, a small terminal of its own inside the terminal's element that pins the current command line, e.g.
 *  "Executing task: dotnet build ..."): read as output, it looked like a second build (launch.mjs also turns it off) */
export async function terminalText(win) {
    return (await win.locator('.terminal-wrapper.active .xterm-rows:not(.terminal-sticky-scroll *), .terminal .xterm-rows:not(.terminal-sticky-scroll *)')
        .allInnerTexts().catch(() => [])).join('\n');
}

/**
 * The whole buffer of the active terminal, scrollback included, through Terminal: Select All and Copy Selection, as a person would
 * (terminalText reads only the rows in view: a command line that a long output, e.g. EF's SQL log, scrolled out of them is not in it).
 * A row the terminal wrapped itself comes back as one line; line ends as \n. Waits for the copy to reach the clipboard (a marker
 * written first); the rows in view when nothing was copied within `seconds` (an empty terminal copies nothing).
 * Read it once the output it should hold is there (the task has ended): the copy is the buffer at that moment.
 */
export async function terminalBuffer(app, win, seconds = 10) {
    const marker = `shinobi-terminal-buffer-${Date.now()}`;
    const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => marker);
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), marker).catch(() => {});
    // Copy Selection acts on the focused terminal
    await win.locator('.terminal-wrapper.active .xterm-screen, .terminal .xterm-screen').first().click({ timeout: 5000 }).catch(() => {});
    await runCommand(win, 'Terminal: Select All').catch(() => {});
    await runCommand(win, 'Terminal: Copy Selection').catch(() => {});
    const deadline = Date.now() + seconds * 1000;
    let copied = await clipboard();
    while (copied === marker && Date.now() < deadline) { await win.waitForTimeout(200); copied = await clipboard(); }
    if (copied !== marker) return copied.replace(/\r\n/g, '\n');
    console.log(`NOTE  terminalBuffer: nothing copied within ${seconds} s, the terminal's rows in view instead`);
    return terminalText(win);
}
