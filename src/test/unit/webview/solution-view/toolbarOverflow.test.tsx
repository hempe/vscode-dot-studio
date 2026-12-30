// #141: the Solution Explorer toolbar stays one row; buttons that don't fit move into its ... menu (Visual Studio's overflow chevron)
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Toolbar } from '../../../../webview/solution-view/components/Toolbar';
import {
    DEFAULT_WIDTHS, DROPDOWN_MIN_WIDTH, OVERFLOW_ORDER, OverflowButton, TOOLBAR_GAP, TOOLBAR_PADDING, overflowButtons, neededWidth,
} from '../../../../webview/solution-view/components/toolbarOverflow';
import { ToolbarState } from '../../../../types/toolbar';

const buttons = { start: 44, sync: 26, refresh: 26, showAllFiles: 26, previewSelectedItems: 26, collapseAll: 26 };
const at = (available: number) => overflowButtons({ available, more: 26, buttons });
// Everything shown: the dropdowns at their smallest, the `...`, the six buttons and nine gaps
const full = 2 * DROPDOWN_MIN_WIDTH + 26 + 44 + 5 * 26 + 9 * TOOLBAR_GAP;

describe('overflowButtons (which buttons move into the ... menu)', () => {
    it('moves nothing while everything fits, also exactly', () => {
        expect(neededWidth({ available: 0, more: 26, buttons }, OVERFLOW_ORDER)).toBe(full);
        expect(at(1000)).toEqual([]);
        expect(at(full)).toEqual([]);
    });

    it('moves the least used first: Preview Selected Items, Sync, Refresh, Show All Files, Collapse All, Start last', () => {
        expect(OVERFLOW_ORDER).toEqual(['previewSelectedItems', 'sync', 'refresh', 'showAllFiles', 'collapseAll', 'start']);
        expect(at(full - 1)).toEqual(['previewSelectedItems']);
        // Each moved button frees its width and a gap
        expect(at(full - 28)).toEqual(['previewSelectedItems']);
        expect(at(full - 29)).toEqual(['previewSelectedItems', 'sync']);
        expect(at(full - 4 * 28)).toEqual(['previewSelectedItems', 'sync', 'refresh', 'showAllFiles']);
        expect(at(full - 5 * 28)).toEqual(['previewSelectedItems', 'sync', 'refresh', 'showAllFiles', 'collapseAll']);
        expect(at(full - 5 * 28 - 1)).toEqual([...OVERFLOW_ORDER]);
    });

    it('moves every button when not even the dropdowns at their smallest and the ... fit (it never moves those)', () => {
        expect(at(40)).toEqual([...OVERFLOW_ORDER]);
    });

    it('uses the measured widths: a wider Start (56 px more) moves two buttons at the width where all fitted', () => {
        const wide = { ...buttons, start: 100 };
        expect(overflowButtons({ available: full, more: 26, buttons: wide })).toEqual(['previewSelectedItems', 'sync']);
        expect(overflowButtons({ available: full - 1, more: 26, buttons: wide })).toEqual(['previewSelectedItems', 'sync', 'refresh']);
    });

    it('moves nothing before the row is laid out (width 0)', () => {
        expect(at(0)).toEqual([]);
        expect(at(-5)).toEqual([]);
    });
});

describe('Toolbar overflow in the page', () => {
    let rowWidth = 0;
    let observed: (() => void)[] = [];
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    beforeAll(() => {
        // jsdom lays nothing out: the row's width is what the test says, the buttons keep their default widths
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
            configurable: true,
            get(this: HTMLElement) { return this.getAttribute('role') === 'toolbar' ? rowWidth : 0; },
        });
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            private readonly callback: () => void;
            constructor(callback: () => void) { this.callback = callback; }
            observe() { observed.push(this.callback); }
            unobserve() { }
            disconnect() { observed = observed.filter(callback => callback !== this.callback); }
        };
    });
    afterAll(() => {
        if (original) { Object.defineProperty(HTMLElement.prototype, 'clientWidth', original); }
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    });
    beforeEach(() => { observed = []; rowWidth = 0; });

    const fullWidth = neededWidth({ available: 0, more: DEFAULT_WIDTHS.more, buttons: DEFAULT_WIDTHS }, OVERFLOW_ORDER) + TOOLBAR_PADDING;
    /** The row's width without `moved` (in OVERFLOW_ORDER) */
    const widthWithout = (moved: readonly OverflowButton[]) => fullWidth - moved.reduce((sum, button) => sum + DEFAULT_WIDTHS[button] + TOOLBAR_GAP, 0);
    const resize = (width: number) => act(() => { rowWidth = width; observed.forEach(callback => callback()); });
    const state = (changes: Partial<ToolbarState> = {}): ToolbarState => ({
        configuration: 'Debug', configurations: ['Debug', 'Release'], activeConfiguration: 'Debug', platforms: ['Any CPU'], activePlatform: 'Any CPU', frameworks: [],
        showAllFiles: true, previewSelectedItems: false, ...changes,
    });
    const show = (onAction: (action: string) => void = () => { }) => render(<Toolbar state={state()} onAction={onAction} onChoose={() => { }} />);
    const inRow = (label: string | RegExp) => !!screen.queryByLabelText(label);
    const moreMenu = () => {
        fireEvent.click(screen.getByLabelText('More'));
        return [...screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^=menuitem], [role=separator]')]
            .map(item => item.getAttribute('role') === 'separator' ? '---' : `${item.getAttribute('aria-checked') === 'true' ? '✓ ' : ''}${item.textContent}`);
    };
    const closeMenu = () => fireEvent.keyDown(document, { key: 'Escape' });

    it('the row never wraps and the dropdowns may shrink', () => {
        show();
        const row = screen.getByRole('toolbar');
        expect(row.style.flexWrap).toBe('nowrap');
        expect(screen.getByLabelText(/^Solution Configuration/).style.minWidth).toBe(`${DROPDOWN_MIN_WIDTH}px`);
        expect(screen.getByLabelText(/^Solution Configuration/).style.overflow).toBe('hidden');
    });

    it('with room, every button is in the row and the ... menu has only its own entries', () => {
        show();
        resize(fullWidth);
        for (const label of ['Start Debugging', 'More ways to start', 'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items', 'Collapse All']) {
            expect(inRow(label)).toBe(true);
        }
        expect(moreMenu()).toEqual(['Open Solution...', 'Recent Projects and Solutions...', 'Create New Project...', '---', 'Options...']);
    });

    it('narrower, Preview Selected Items and then Sync move into the ... menu with their labels, in the row order, before its own entries', () => {
        show();
        resize(fullWidth - 1);
        expect(inRow('Preview Selected Items')).toBe(false);
        expect(inRow('Sync with Active Document')).toBe(true);
        expect(moreMenu()).toEqual(['Preview Selected Items', '---', 'Open Solution...', 'Recent Projects and Solutions...', 'Create New Project...', '---', 'Options...']);
        closeMenu();

        resize(widthWithout(['previewSelectedItems']) - 1);
        expect(inRow('Sync with Active Document')).toBe(false);
        expect(moreMenu()).toEqual(['Sync with Active Document', 'Preview Selected Items', '---', 'Open Solution...', 'Recent Projects and Solutions...', 'Create New Project...', '---', 'Options...']);
    });

    it('the switches keep their state in the menu (Show All Files on, a check box)', () => {
        show();
        resize(widthWithout(['previewSelectedItems', 'sync', 'refresh']) - 1);
        expect(moreMenu().slice(0, 5)).toEqual(['Sync with Active Document', 'Refresh', '✓ Show All Files', 'Preview Selected Items', '---']);
        const showAll = screen.getAllByRole('menuitemcheckbox').find(item => item.textContent === 'Show All Files')!;
        expect(showAll.getAttribute('aria-checked')).toBe('true');
        const preview = screen.getAllByRole('menuitemcheckbox').find(item => item.textContent === 'Preview Selected Items')!;
        expect(preview.getAttribute('aria-checked')).toBe('false');
    });

    it('at its narrowest everything is in the menu, Start with the other ways to start, and each entry reports its action', () => {
        const actions: string[] = [];
        show(action => actions.push(action));
        resize(60);
        for (const label of ['Start Debugging', 'More ways to start', 'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items', 'Collapse All']) {
            expect(inRow(label)).toBe(false);
        }
        expect(inRow(/^Solution Configuration/)).toBe(true);
        expect(inRow(/^Target Framework or Startup Profile/)).toBe(true);
        const entries = ['Start Debugging', 'Start Without Debugging', 'Start with dotnet watch (Hot Reload)', 'Attach to Process...',
            'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items', 'Collapse All'];
        expect(moreMenu()).toEqual([...entries.slice(0, 3), '---', entries[3], '---', ...entries.slice(4).map(entry => entry === 'Show All Files' ? '✓ Show All Files' : entry),
            '---', 'Open Solution...', 'Recent Projects and Solutions...', 'Create New Project...', '---', 'Options...']);
        closeMenu();
        for (const entry of entries) {
            fireEvent.click(screen.getByLabelText('More'));
            fireEvent.click([...screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^=menuitem]')].find(item => item.textContent === entry)!);
        }
        expect(actions).toEqual(['debug', 'startWithoutDebugging', 'startWithHotReload', 'attachToProcess', 'sync', 'refresh', 'showAllFiles', 'previewSelectedItems', 'collapseAll']);
    });

    it('the moved entries work with the keyboard like the rest of the menu', () => {
        const actions: string[] = [];
        show(action => actions.push(action));
        resize(widthWithout(['previewSelectedItems']) - 1);
        fireEvent.click(screen.getByLabelText('More'));
        const menu = screen.getByRole('menu');
        fireEvent.keyDown(menu, { key: 'ArrowDown' });
        expect(document.activeElement?.textContent).toBe('Sync with Active Document');
        fireEvent.click(document.activeElement!);
        expect(actions).toEqual(['sync']);
    });

    it('wider again, the buttons come back into the row and leave the menu', () => {
        show();
        resize(60);
        expect(inRow('Collapse All')).toBe(false);
        resize(fullWidth);
        for (const label of ['Start Debugging', 'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items', 'Collapse All']) {
            expect(inRow(label)).toBe(true);
        }
        expect(moreMenu()).toEqual(['Open Solution...', 'Recent Projects and Solutions...', 'Create New Project...', '---', 'Options...']);
    });

    it('the dropdowns show their whole value in the tooltip (the text may be cut)', () => {
        render(<Toolbar state={state({ configuration: 'Debug | x64', startup: 'Web and Worker' })} onAction={() => { }} onChoose={() => { }} />);
        expect(screen.getByLabelText(/^Solution Configuration/).getAttribute('title')).toBe('Solution Configuration: Debug | x64');
        expect(screen.getByLabelText(/^Target Framework or Startup Profile/).getAttribute('title')).toBe('Target Framework or Startup Profile: Web and Worker');
    });
});
