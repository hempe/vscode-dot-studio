/**
 * Scroll bars like VS Code's own: thin, no arrow buttons, a transparent track and a translucent grey thumb in the theme's
 * slider colours (darker on hover and while dragging). The thumb is hidden at rest and fades in while the mouse is over the
 * scrolled area or while it scrolls (`data-scrolling`, set by `trackScrolling` in `webview/shared/scrollbarFade.ts`), and fades
 * out when that ends: in 100 ms and out in 800 ms, VS Code's times. With reduced motion it shows and hides without a fade.
 *
 * Chromium cannot animate a scroll bar part itself, so the fade is a registered custom property (`--shinobi-scrollbar-fade`)
 * that transitions on the scrolling element; the thumb inherits it and mixes the theme's colour with transparent by it. Every
 * element sets it to 0% itself, or it would inherit the shown value of a hovered parent. The
 * transition is in a `:where()` rule (no specificity), so a view's own `transition` on an element wins (that element's thumb
 * then shows and hides without the fade).
 *
 * VS Code's webview stylesheet sets `scrollbar-color` on the page, and where `scrollbar-color` or `scrollbar-width` is not
 * `auto` Chromium ignores the `::-webkit-scrollbar` rules, so both are reset on the scrolling element first.
 */
export const SCROLLBAR_FADE_PROPERTY = '--shinobi-scrollbar-fade';

/** The attribute `trackScrolling` puts on an element while it scrolls (the same name as in `webview/shared/scrollbarFade.ts`) */
export const SCROLLING_ATTRIBUTE = 'data-scrolling';

export function scrollbarCss(selectors: string | string[]): string {
    const list = [selectors].flat();
    const fade = SCROLLBAR_FADE_PROPERTY;
    const shown = list.flatMap(s => [`${s}:hover`, `${s}[${SCROLLING_ATTRIBUTE}]`]).join(', ');
    return `
        @property ${fade} { syntax: '<percentage>'; inherits: true; initial-value: 0%; }
        :where(${list.join(', ')}) { transition: ${fade} 800ms linear; }
        :where(${shown}) { transition-duration: 100ms; }
        @media (prefers-reduced-motion: reduce) { :where(${list.join(', ')}) { transition: none; } }
        ${shown} { ${fade}: 100%; }` + list.map(selector => `
        ${selector} { scrollbar-width: auto; scrollbar-color: auto; ${fade}: 0%; }
        ${selector}::-webkit-scrollbar { width: 10px; height: 10px; background: transparent; }
        ${selector}::-webkit-scrollbar-track,
        ${selector}::-webkit-scrollbar-corner { background: transparent; }
        ${selector}::-webkit-scrollbar-button { display: none; }
        ${selector}::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--vscode-scrollbarSlider-background) var(${fade}), transparent); }
        ${selector}::-webkit-scrollbar-thumb:hover { background: var(--vscode-scrollbarSlider-hoverBackground); }
        ${selector}::-webkit-scrollbar-thumb:active { background: var(--vscode-scrollbarSlider-activeBackground); }`).join('');
}

/** The scroll bars of the whole page: `:root` and everything in it (lists, menus and panels scroll too); these selectors beat the page style's `html` rule */
export const allScrollbarsCss = () => scrollbarCss([':root', ':root *']);
