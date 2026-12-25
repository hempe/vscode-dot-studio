// One Tab stop per list (#202): the keys' moves, type-to-find, and the roving tabindex over a rendered list
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import React, { useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { moveIndex, TypeAhead, useRovingTabIndex } from '../../../../webview/shared/rovingFocus';

describe('moveIndex', () => {
    it('Up/Down one item, Home/End the ends, Page Up/Page Down a page; it stops at the ends', () => {
        expect(moveIndex('ArrowDown', 2, 5)).toBe(3);
        expect(moveIndex('ArrowDown', 4, 5)).toBe(4);
        expect(moveIndex('ArrowUp', 0, 5)).toBe(0);
        expect(moveIndex('Home', 3, 5)).toBe(0);
        expect(moveIndex('End', 0, 5)).toBe(4);
        expect(moveIndex('PageDown', 1, 50, 10)).toBe(11);
        expect(moveIndex('PageDown', 45, 50, 10)).toBe(49);
        expect(moveIndex('PageUp', 5, 50, 10)).toBe(0);
    });

    it('starts at the first item when none is current; other keys and empty lists move nothing', () => {
        expect(moveIndex('ArrowDown', -1, 3)).toBe(0);
        expect(moveIndex('ArrowUp', -1, 3)).toBe(0);
        expect(moveIndex('a', 0, 3)).toBeUndefined();
        expect(moveIndex('ArrowDown', -1, 0)).toBeUndefined();
    });
});

describe('TypeAhead', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const names = ['Console App', 'Class Library', 'Blazor Web App', 'Worker Service', 'xUnit Test Project'];

    it('letters typed within a second add up to a word; after a pause it starts again', () => {
        const find = new TypeAhead();
        expect(find.find({ key: 'w' }, names, 0)).toBe(3);
        expect(find.find({ key: 'o' }, names, 3)).toBe(3);
        vi.advanceTimersByTime(1500);
        expect(find.find({ key: 'b' }, names, 3)).toBe(2);
    });

    it('a letter typed again goes to the next item that starts with it (round)', () => {
        const find = new TypeAhead();
        expect(find.find({ key: 'c' }, names, -1)).toBe(0);
        expect(find.find({ key: 'c' }, names, 0)).toBe(1);
        expect(find.find({ key: 'c' }, names, 1)).toBe(0);
    });

    it('ignores keys with Ctrl, Alt or Cmd, keys that are not letters, and a Space that does not continue a word', () => {
        const find = new TypeAhead();
        expect(find.find({ key: 'c', ctrlKey: true }, names, 0)).toBeUndefined();
        expect(find.find({ key: 'ArrowDown' }, names, 0)).toBeUndefined();
        expect(find.find({ key: ' ' }, names, 0)).toBeUndefined();
        expect(find.find({ key: 'c' }, names, -1)).toBe(0);
        expect(find.typing).toBe(true);
        expect(find.find({ key: 'o' }, names, 0)).toBe(0);
        expect(find.find({ key: 'n' }, names, 0)).toBe(0);
        expect(find.find({ key: 'z' }, names, 0)).toBeUndefined();
    });
});

const List: React.FC<{ names: string[]; selected?: string; inner?: boolean }> = ({ names, selected, inner }) => {
    const list = useRef<HTMLUListElement>(null);
    const [moved, setMoved] = useState('');
    const keys = useRovingTabIndex(list, {
        items: 'li',
        initial: items => items.find(item => item.dataset.name === selected),
        onMove: item => setMoved(item.dataset.name ?? ''),
        name: item => item.dataset.name ?? '',
        innerControls: inner,
    });
    return (
        <>
            <button>before</button>
            <ul ref={list} onKeyDown={keys}>
                {names.map(name => <li key={name} data-name={name}>{name}<a href={`#${name}`}>link {name}</a></li>)}
            </ul>
            <output>{moved}</output>
        </>
    );
};
const item = (name: string) => document.querySelector(`li[data-name="${name}"]`) as HTMLLIElement;
/** The Tab stops in the list: an item by its name, a link by its text */
const stops = () => [...document.querySelectorAll<HTMLElement>('li, li a')].filter(element => element.tabIndex === 0)
    .map(element => element.dataset.name ?? element.textContent);

describe('useRovingTabIndex', () => {
    it('makes the list one Tab stop: the first item, or the initial one; its inner links are not stops', () => {
        const { unmount } = render(<List names={['a', 'b', 'c']} />);
        expect(stops()).toEqual(['a']);
        unmount();
        render(<List names={['a', 'b', 'c']} selected="b" />);
        expect(stops()).toEqual(['b']);
    });

    it('the keys move the focus and the Tab stop, and tell the list; type-to-find too', () => {
        render(<List names={['alpha', 'beta', 'gamma', 'delta']} />);
        item('alpha').focus();
        fireEvent.keyDown(item('alpha'), { key: 'ArrowDown' });
        expect(document.activeElement).toBe(item('beta'));
        expect(stops()).toEqual(['beta']);
        expect(screen.getByRole('status').textContent).toBe('beta');
        fireEvent.keyDown(item('beta'), { key: 'End' });
        expect(document.activeElement).toBe(item('delta'));
        fireEvent.keyDown(item('delta'), { key: 'g' });
        expect(document.activeElement).toBe(item('gamma'));
        fireEvent.keyDown(item('gamma'), { key: 'Home' });
        expect(document.activeElement).toBe(item('alpha'));
    });

    it('a click (focus) in an item makes it the Tab stop', () => {
        render(<List names={['a', 'b', 'c']} />);
        act(() => item('c').focus());
        expect(stops()).toEqual(['c']);
    });

    it('with inner controls, the current item\'s links stay Tab stops after it; a key on a link is the link\'s', () => {
        render(<List names={['a', 'b']} inner />);
        expect(stops()).toEqual(['a', 'link a']);
        const link = screen.getByText('link a');
        link.focus();
        fireEvent.keyDown(link, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(link);
    });

    it('when the current item is gone, the Tab stop goes to the initial or first one', () => {
        const { rerender } = render(<List names={['a', 'b', 'c']} />);
        act(() => item('c').focus());
        rerender(<List names={['a', 'b']} />);
        expect(stops()).toEqual(['a']);
    });
});
