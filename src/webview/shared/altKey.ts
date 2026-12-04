/**
 * Whether a key event is Alt on its own (or Alt with a character, a menu mnemonic such as Alt+F) that would open VS Code's menu bar and so has to be cancelled.
 * Alt with a named key (Alt+Enter: Properties) or with Shift (Shift+Alt+A: Add Existing Item; no mnemonic uses Shift) is a key binding and goes through to VS Code.
 * Not AltGr (Windows reports it as Ctrl+Alt, `getModifierState('AltGraph')`), not Option characters on a Mac, and not anything
 * typed into an input: `@`, `#`, `[`, `{`, `\` need those keys on Swiss, German and many other layouts.
 */
export function blocksVsCodeMenu(event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'shiftKey' | 'key' | 'getModifierState'> & { target: EventTarget | null }): boolean {
    if (!event.altKey && event.key !== 'Alt') {
        return false;
    }
    if (event.key !== 'Alt' && (event.key.length > 1 || event.shiftKey)) {
        return false;
    }
    const target = event.target as HTMLElement | null;
    const editable = !!target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    if (editable) {
        return false;
    }
    return !(event.getModifierState?.('AltGraph') || (event.ctrlKey && event.altKey));
}
