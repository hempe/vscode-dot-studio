import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCROLL_HIDE_DELAY_MS, SCROLLING_ATTRIBUTE, trackScrolling } from '../../../../webview/shared/scrollbarFade';
import { SCROLLING_ATTRIBUTE as CSS_ATTRIBUTE } from '../../../../webview/providers/views/scrollbar';

describe('trackScrolling', () => {
    let stop: () => void;
    let list: HTMLElement;

    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = '<div id="list"></div><div id="other"></div>';
        list = document.getElementById('list')!;
        stop = trackScrolling(document);
    });

    afterEach(() => {
        stop();
        vi.useRealTimers();
    });

    const scroll = (target: EventTarget) => target.dispatchEvent(new Event('scroll'));

    it('uses the attribute the page style shows the thumb for', () => {
        expect(SCROLLING_ATTRIBUTE).toBe(CSS_ATTRIBUTE);
    });

    it('marks the element that scrolls, and only that one', () => {
        scroll(list);
        expect(list.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(true);
        expect(document.getElementById('other')!.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(false);
    });

    it('lets the thumb fade out 500 ms after the last scroll, as VS Code does', () => {
        expect(SCROLL_HIDE_DELAY_MS).toBe(500);
        scroll(list);
        vi.advanceTimersByTime(499);
        expect(list.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(true);
        vi.advanceTimersByTime(1);
        expect(list.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(false);
    });

    it('keeps it shown while scrolling goes on', () => {
        scroll(list);
        vi.advanceTimersByTime(400);
        scroll(list);
        vi.advanceTimersByTime(400);
        expect(list.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(true);
        vi.advanceTimersByTime(100);
        expect(list.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(false);
    });

    it('marks the page itself when the document scrolls', () => {
        scroll(document);
        expect(document.documentElement.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(true);
        vi.advanceTimersByTime(SCROLL_HIDE_DELAY_MS);
        expect(document.documentElement.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(false);
    });

    it('stops listening and clears its marks when stopped', () => {
        scroll(list);
        stop();
        expect(list.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(false);
        scroll(list);
        expect(list.hasAttribute(SCROLLING_ATTRIBUTE)).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });
});
