/** The attribute an element has while it scrolls; the page style (`providers/views/scrollbar.ts`) shows its scroll bar thumb then */
export const SCROLLING_ATTRIBUTE = 'data-scrolling';

/** How long after the last scroll the thumb starts to fade out (VS Code's own scroll bars: 500 ms, then an 800 ms fade) */
export const SCROLL_HIDE_DELAY_MS = 500;

/**
 * Marks whatever scrolls in the page with `data-scrolling` until it has not scrolled for `delay` ms, so its scroll bar shows
 * while it scrolls (by wheel, keyboard or a script) also when the mouse is elsewhere, as in VS Code's own views. One listener for
 * the whole page (scroll events do not bubble, but they pass the document in the capture phase). Returns a function that stops it.
 */
export function trackScrolling(doc: Document = document, delay: number = SCROLL_HIDE_DELAY_MS): () => void {
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();
    const onScroll = (event: Event) => {
        const target = event.target instanceof Element ? event.target : doc.documentElement;
        target.setAttribute(SCROLLING_ATTRIBUTE, '');
        clearTimeout(timers.get(target));
        timers.set(target, setTimeout(() => {
            timers.delete(target);
            target.removeAttribute(SCROLLING_ATTRIBUTE);
        }, delay));
    };
    doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
        doc.removeEventListener('scroll', onScroll, { capture: true });
        for (const [target, timer] of timers) {
            clearTimeout(timer);
            target.removeAttribute(SCROLLING_ATTRIBUTE);
        }
        timers.clear();
    };
}
