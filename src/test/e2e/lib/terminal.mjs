// VS Code's terminals: their text (the DOM renderer) and how a task's command line starts.

// `dotnet` at the start of a command line in a task terminal: VS Code writes the program it resolved for a
// ProcessExecution('dotnet'), on Windows "C:\Program Files\dotnet\dotnet.EXE" (with a space), on Linux "dotnet"
export const DOTNET_IN_TERMINAL = String.raw`(?:[^\s*][^*\n]*?[\\/])?dotnet(?:\.[Ee][Xx][Ee])?`;

/** The text of the visible terminal (the DOM renderer: terminal.integrated.gpuAcceleration off) */
export async function terminalText(win) {
    return (await win.locator('.terminal-wrapper.active .xterm-rows, .terminal .xterm-rows').allInnerTexts().catch(() => [])).join('\n');
}
