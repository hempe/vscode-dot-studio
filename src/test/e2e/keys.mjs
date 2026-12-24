// A shortcut written as on Windows and Linux ('Control+Shift+p'), spelled for the system the check runs on. On macOS VS Code puts most
// Ctrl shortcuts on Cmd (Meta); these stay on Control there: Go to Line (Ctrl+G), Run Without Debugging (Ctrl+F5), Trigger Suggest
// (Ctrl+Space), and our Ctrl+Alt bindings (the Solution Explorer's Ctrl+Alt+L, Exception Settings' Ctrl+Alt+E: package.json gives them no
// Cmd). Ctrl+Home/End (the top or end of the editor or a text box) are Cmd+Up/Down there, and Delete in the Solution Explorer is
// Cmd+Backspace (our key bindings' `mac`, as in Finder). lib/launch.mjs sends every win.keyboard.press through key(); a locator's press
// needs it written out: cell.press(key('Control+End')). A key meant for a terminal's program (Ctrl+C, Ctrl+R, Ctrl+[ as Escape) is Ctrl
// on macOS too: win.keyboard.pressAsWritten('Control+c'). A Ctrl+click is { modifiers: ['ControlOrMeta'] } (Playwright's own: Ctrl+click
// is a right click on macOS).

export const mac = process.platform === 'darwin';

/** `combo` for this system (`platform`: process.platform, given in tests) */
export function key(combo, platform = process.platform) {
    if (platform !== 'darwin') return combo;
    if (combo === 'Delete') return 'Meta+Backspace';
    if (!/^Control\+/.test(combo)) return combo;
    if (/^Control\+(g|F5|Space|Alt\+.*)$/.test(combo)) return combo;
    if (combo === 'Control+Home') return 'Meta+ArrowUp';
    if (combo === 'Control+End') return 'Meta+ArrowDown';
    return combo.replace(/^Control\+/, 'Meta+');
}

/**
 * Every keyboard.press of `win` and of the app's later windows goes through key() on macOS; keyboard.pressAsWritten presses the key as
 * written on every system (a terminal's Ctrl+C)
 */
export function spellKeys(app, win) {
    const patch = page => {
        if (page.keyboard.pressAsWritten) return;
        const press = page.keyboard.press.bind(page.keyboard);
        page.keyboard.pressAsWritten = press;
        if (mac) page.keyboard.press = (combo, options) => press(key(combo), options);
    };
    patch(win);
    app.on('window', patch);
}
