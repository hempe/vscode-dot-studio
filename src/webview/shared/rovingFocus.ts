import React, { useLayoutEffect, useRef } from 'react';

/**
 * One Tab stop per list, as VS Code's lists and Visual Studio's (#202): only the list's current item can be reached with Tab (a roving
 * tabindex), the arrow keys move inside the list.
 */

/** Rows a Page Up or Page Down moves when the list's height is not known (a list that is not laid out) */
const DEFAULT_PAGE = 10;

/** How many items fit in the list's view: the rows Page Up and Page Down move, as in VS Code's lists */
export function pageSize(list: HTMLElement | null | undefined, item: HTMLElement | null | undefined): number {
    const height = item?.getBoundingClientRect().height ?? 0;
    // the list scrolls in itself or in the page
    const scroller = list && list.scrollHeight > list.clientHeight + 1 ? list : document.scrollingElement;
    const view = scroller?.clientHeight || window.innerHeight;
    return height > 0 && view > 0 ? Math.max(1, Math.floor(view / height) - 1) : DEFAULT_PAGE;
}

/**
 * The index a list key moves to from `index` (-1: none yet) in a list of `count` items: Up/Down one item, Home/End the first and last,
 * Page Up/Page Down a page; it stops at the ends (no wrapping, as VS Code's lists). Undefined for any other key, or an empty list.
 */
export function moveIndex(key: string, index: number, count: number, page = DEFAULT_PAGE): number | undefined {
    if (count === 0) {
        return undefined;
    }
    const target = key === 'ArrowDown' ? (index < 0 ? 0 : index + 1)
        : key === 'ArrowUp' ? (index < 0 ? 0 : index - 1)
            : key === 'Home' ? 0
                : key === 'End' ? count - 1
                    : key === 'PageDown' ? Math.max(index, 0) + page
                        : key === 'PageUp' ? Math.max(index, 0) - page
                            : undefined;
    return target === undefined ? undefined : Math.max(0, Math.min(count - 1, target));
}

/** Type-to-find: the typed letters (they add up while typed within a second, as in VS Code's lists) */
export class TypeAhead {
    private typed = '';
    private last = 0;

    constructor(private readonly delay = 1000) { }

    /**
     * The index of the item whose name starts with what was typed, or undefined (also for a key that is not a letter to find). A letter
     * typed again on its own goes to the next item that starts with it.
     */
    find(event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, names: readonly string[], current: number): number | undefined {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || (event.key === ' ' && !this.typing)) {
            return undefined;
        }
        const now = Date.now();
        this.typed = now - this.last > this.delay ? event.key.toLowerCase() : this.typed + event.key.toLowerCase();
        this.last = now;
        const repeated = this.typed.length > 1 && [...this.typed].every(letter => letter === this.typed[0]);
        const text = repeated ? this.typed[0] : this.typed;
        // a new search starts after the current item; a longer word may stay on it
        const start = text.length === 1 ? current + 1 : Math.max(current, 0);
        for (let step = 0; step < names.length; step++) {
            const index = (start + step) % names.length;
            if (names[index].toLowerCase().startsWith(text)) {
                return index;
            }
        }
        return undefined;
    }

    /** Whether letters are being typed (a Space then belongs to the word, not to the item) */
    get typing(): boolean {
        return !!this.typed && Date.now() - this.last <= this.delay;
    }
}

export interface RovingOptions {
    /** The list's items (a selector inside the list) */
    items: string;
    /** The item that gets the Tab stop when the focus has not been in the list yet, or its item is gone (else the first) */
    initial?: (items: HTMLElement[]) => HTMLElement | undefined;
    /** The focus moved to an item by a key (a list where the selection follows the focus selects it here) */
    onMove?: (item: HTMLElement, event: React.KeyboardEvent) => void;
    /** The name type-to-find matches (none: no type-to-find) */
    name?: (item: HTMLElement) => string;
    /** Links and buttons in the current item stay Tab stops (after the item); in the other items they are not */
    innerControls?: boolean;
}

const INNER = 'a[href], button, input, select, textarea';

/**
 * A roving tabindex over a list the page renders (rows of a table, entries of a list box): after each render the current item (the
 * one last focused, else `initial`, else the first) has `tabIndex` 0 and the others -1. The returned handler moves the focus with
 * Up/Down, Home/End, Page Up/Page Down and type-to-find; put it on the list's `onKeyDown`. The items must not set `tabIndex` themselves.
 */
export function useRovingTabIndex(list: React.RefObject<HTMLElement | null>, options: RovingOptions): (event: React.KeyboardEvent) => void {
    const current = useRef<HTMLElement | undefined>(undefined);
    const typeAhead = useRef(new TypeAhead());
    const optionsRef = useRef(options);
    optionsRef.current = options;

    const itemsOf = (): HTMLElement[] => list.current ? [...list.current.querySelectorAll<HTMLElement>(optionsRef.current.items)] : [];
    const apply = () => {
        const items = itemsOf();
        const { initial, innerControls } = optionsRef.current;
        const chosen = current.current && items.includes(current.current) ? current.current : (initial?.(items) ?? items[0]);
        for (const item of items) {
            item.tabIndex = item === chosen ? 0 : -1;
            for (const inner of item.querySelectorAll<HTMLElement>(INNER)) {
                inner.tabIndex = innerControls && item === chosen ? 0 : -1;
            }
        }
    };

    useLayoutEffect(apply);
    useLayoutEffect(() => {
        const element = list.current;
        if (!element) {
            return;
        }
        // a click or any focus inside an item makes it the current one
        const focused = (event: FocusEvent) => {
            const item = (event.target as HTMLElement).closest?.(optionsRef.current.items) as HTMLElement | null;
            if (item && element.contains(item) && item !== current.current) {
                current.current = item;
                apply();
            }
        };
        element.addEventListener('focusin', focused);
        return () => element.removeEventListener('focusin', focused);
    });

    return (event: React.KeyboardEvent) => {
        const items = itemsOf();
        const target = event.target as HTMLElement;
        // the keys of a control inside an item (a link) stay its own
        if (!items.includes(target) || event.altKey) {
            return;
        }
        const index = items.indexOf(target);
        const { name, onMove } = optionsRef.current;
        let next = moveIndex(event.key, index, items.length, pageSize(list.current, target));
        if (next === undefined && name) {
            next = typeAhead.current.find(event, items.map(name), index);
        }
        if (next === undefined) {
            return;
        }
        event.preventDefault();
        const item = items[next];
        current.current = item;
        apply();
        item.focus();
        item.scrollIntoView?.({ block: 'nearest' });
        onMove?.(item, event);
    };
}
