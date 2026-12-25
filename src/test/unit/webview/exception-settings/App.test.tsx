// The Exception Settings page: Visual Studio's layout (Break When Thrown checkboxes, the Additional Actions column, a row's context
// for the native context menu), search and filter, selection, keys, the add row, the stop and the notes
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../../../webview/exception-settings/App';
import type { ExceptionRowContext, ExceptionSettingsRequest, ExceptionSettingsState } from '../../../../types/exceptionSettings';
import { ALL_TYPES, NO_TYPES } from '../../../../types/exceptionFilters';
import { exceptionSettingsRequests, ExceptionSettingsMessage } from '../../../../types/exceptionSettings';
import { pageContract, requestContract } from '../../helpers/contractTest';

const IOE = 'System.InvalidOperationException';
const ANE = 'System.ArgumentNullException';
const AOE = 'System.ArgumentOutOfRangeException';
const KNF = 'System.Collections.Generic.KeyNotFoundException';
const MINE = 'My.OrderNotFoundException';
const CATALOG = [ANE, AOE, KNF, IOE, MINE];

const baseState = (patch: Partial<ExceptionSettingsState> = {}): ExceptionSettingsState => ({
    catalog: CATALOG,
    settings: { overrides: {}, custom: [MINE] },
    editor: { thrown: NO_TYPES, userUnhandled: ALL_TYPES },
    editorSeen: true,
    debugger: 'vsdbg',
    ...patch,
});

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
const row = (name: string) => screen.getByText(name).closest('tr') as HTMLTableRowElement;
const thrownBox = (name: string) => screen.getByLabelText(`${name}: Break When Thrown`) as HTMLInputElement;
const rootBox = () => screen.getByLabelText('Common Language Runtime Exceptions: Break When Thrown') as HTMLInputElement;
const categoryRow = () => rootBox().closest('tr') as HTMLTableRowElement;
/** The rows and controls of the tree Tab stops at */
const tabStops = () => [...screen.getByRole('treegrid').querySelectorAll<HTMLElement>('tr, input, button')].filter(element => element.tabIndex >= 0);
const context = (element: HTMLElement) => JSON.parse(element.getAttribute('data-vscode-context')!) as ExceptionRowContext;
const visibleNames = () => screen.getAllByRole('row').map(entry => entry.textContent ?? '').filter(text => CATALOG.some(name => text.includes(name)));
const selectedNames = () => screen.getAllByRole('row').filter(entry => entry.getAttribute('aria-selected') === 'true')
    .map(entry => CATALOG.find(name => entry.textContent?.includes(name)));

let sent: ExceptionSettingsRequest[];
const lastSent = () => sent.filter(request => request.type !== 'select' && request.type !== 'ready').pop();
const lastSelection = () => (sent.filter(request => request.type === 'select').pop() as { names: string[] } | undefined)?.names;

let scrolled: string[];

beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent ?? ''); };
});

afterEach(() => { vi.restoreAllMocks(); });

function setup(state: ExceptionSettingsState = baseState()) {
    sent = [];
    render(<App api={{ postMessage: (request: ExceptionSettingsRequest) => sent.push(request) }} />);
    send({ type: 'state', state });
}

describe('Exception Settings page: layout', () => {
    it('asks for its state, and shows the title until it comes', () => {
        sent = [];
        render(<App api={{ postMessage: (request: ExceptionSettingsRequest) => sent.push(request) }} />);
        expect(sent[0]).toEqual({ type: 'ready' });
        expect(screen.getByRole('heading').textContent).toBe('Exception Settings');
        expect(screen.queryByRole('table')).toBeNull();
    });

    it('has Visual Studio\'s columns: one Break When Thrown checkbox column, the exception, Additional Actions', () => {
        setup();
        expect(screen.getAllByRole('columnheader').map(header => header.textContent)).toEqual(['Break When Thrown', 'Exception', 'Additional Actions']);
        expect(within(row(IOE)).getAllByRole('checkbox')).toHaveLength(1);
        expect(screen.queryByText('Break When User-Unhandled')).toBeNull();
    });

    it('fits a narrow tab: a type name may break after its dots, Continue when unhandled in user code may wrap (838 px in 668 on Windows, check-ui-polish)', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { userUnhandled: false } }, custom: [MINE] } }));
        const name = row(IOE).querySelectorAll('td')[1];
        expect(name.textContent).toBe(IOE);
        expect(name.querySelectorAll('wbr')).toHaveLength(IOE.split('.').length - 1);
        const style = document.querySelector('style')?.textContent ?? '';
        expect(style).not.toMatch(/td\.actions \{[^}]*nowrap/);
    });

    it('does not squeeze Additional Actions to its narrowest: in a wide tab Continue when unhandled in user code stays on one line (the Contoso tour walk: three lines per row at 1600 px)', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { userUnhandled: false } }, custom: [MINE] } }));
        const header = screen.getByRole('columnheader', { name: 'Additional Actions' });
        expect(header.style.width).toBe('');
    });

    it('checks the types that break when thrown (the type\'s choice, else the Breakpoints section)', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { thrown: true } }, custom: [MINE] }, editor: { thrown: { kind: 'only', types: [KNF] }, userUnhandled: ALL_TYPES } }));
        expect([IOE, KNF, ANE].map(name => thrownBox(name).checked)).toEqual([true, true, false]);
    });

    it('shows Continue when unhandled in user code for the types that do not break when user-unhandled', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { userUnhandled: false } }, custom: [MINE] } }));
        expect(row(IOE).textContent).toContain('Continue when unhandled in user code');
        expect(row(ANE).textContent).not.toContain('Continue when unhandled in user code');
    });

    it('gives every row its context for the native menu', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { userUnhandled: false } }, custom: [MINE] } }));
        expect(context(row(IOE))).toEqual({ webviewSection: 'exceptionType', exceptionType: IOE, exceptionContinuesUnhandled: true, exceptionAdded: false, preventDefaultContextMenuItems: true });
        expect(context(row(MINE))).toMatchObject({ exceptionType: MINE, exceptionContinuesUnhandled: false, exceptionAdded: true });
        expect(row(MINE).textContent).toContain('(added)');
    });

    it('the category row: tri-state Break When Thrown, and Continue when unhandled when no type breaks user-unhandled', () => {
        setup();
        expect(rootBox().checked).toBe(false);
        expect(rootBox().indeterminate).toBe(false);
        const category = rootBox().closest('tr') as HTMLTableRowElement;
        expect(context(category)).toEqual({ webviewSection: 'exceptionCategory', exceptionContinuesUnhandled: false, preventDefaultContextMenuItems: true });

        send({ type: 'state', state: baseState({ settings: { overrides: { [IOE]: { thrown: true } }, custom: [] } }) });
        expect(rootBox().indeterminate).toBe(true);
        expect(rootBox().getAttribute('aria-checked')).toBe('mixed');

        send({ type: 'state', state: baseState({ settings: { allThrown: true, allUserUnhandled: false, overrides: {}, custom: [] } }) });
        expect(rootBox().checked).toBe(true);
        expect(rootBox().indeterminate).toBe(false);
        expect(context(rootBox().closest('tr') as HTMLElement).exceptionContinuesUnhandled).toBe(true);
        expect((rootBox().closest('tr') as HTMLElement).textContent).toContain('Continue when unhandled in user code');
    });

    it('the category checkbox sets every type: on from empty or mixed, off from checked', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { thrown: true } }, custom: [] } }));
        fireEvent.click(rootBox());
        expect(lastSent()).toEqual({ type: 'setAll', column: 'thrown', value: true });
        send({ type: 'state', state: baseState({ settings: { allThrown: true, overrides: {}, custom: [] } }) });
        fireEvent.click(rootBox());
        expect(lastSent()).toEqual({ type: 'setAll', column: 'thrown', value: false });
    });

    it('the twisty folds the list', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: '▾' }));
        expect(screen.queryByText(IOE)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '▸' }));
        expect(screen.getByText(IOE)).toBeTruthy();
    });

    it('the link shows the Breakpoints section', () => {
        setup();
        fireEvent.click(screen.getByText('Show the Breakpoints section'));
        expect(lastSent()).toEqual({ type: 'openBreakpoints' });
    });

    it('shows an error until the next state or Dismiss', () => {
        setup();
        send({ type: 'error', message: 'Nope.' });
        expect(screen.getByRole('alert').textContent).toContain('Nope.');
        fireEvent.click(screen.getByText('Dismiss'));
        expect(screen.queryByRole('alert')).toBeNull();
        send({ type: 'error', message: 'Again.' });
        send({ type: 'state', state: baseState() });
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('Exception Settings page: notes', () => {
    it.each<[ExceptionSettingsState['debugger'], string | undefined]>([
        ['vsdbg', 'Microsoft\'s debugger'],
        ['netcoredbg', 'Open VSX C# extension (netcoredbg)'],
        ['unknown', undefined],
    ])('the note for %s', (kind, expected) => {
        setup(baseState({ debugger: kind }));
        const notes = [...document.querySelectorAll('p.note')].map(note => note.textContent).join('\n');
        if (expected) {
            expect(notes).toContain(expected);
        } else {
            expect(notes).not.toMatch(/Microsoft's debugger|netcoredbg/);
        }
    });

    it('says the filters are the defaults until the first session', () => {
        setup(baseState({ editorSeen: false }));
        expect(document.body.textContent).toContain('Until the first debug session');
        send({ type: 'state', state: baseState() });
        expect(document.body.textContent).not.toContain('Until the first debug session');
    });
});

describe('Exception Settings page: search and filter', () => {
    it('Search filters by name, ignoring case', () => {
        setup();
        fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'argument' } });
        expect(visibleNames()).toHaveLength(2);
        fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'nothing like it' } });
        expect(screen.getByText('No exception matches.')).toBeTruthy();
    });

    it('Show only checked leaves the types that break when thrown', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { thrown: true }, [ANE]: { userUnhandled: false } }, custom: [MINE] } }));
        fireEvent.click(screen.getByLabelText('Show only checked'));
        expect(visibleNames()).toEqual([expect.stringContaining(IOE)]);
    });
});

describe('Exception Settings page: selection', () => {
    it('click selects one row, Ctrl+click adds and removes, Shift+click selects the range; the host hears of it', () => {
        setup();
        fireEvent.click(row(ANE));
        expect(selectedNames()).toEqual([ANE]);
        fireEvent.click(row(KNF), { ctrlKey: true });
        expect(selectedNames()).toEqual([ANE, KNF]);
        fireEvent.click(row(ANE), { ctrlKey: true });
        expect(selectedNames()).toEqual([KNF]);
        fireEvent.click(row(AOE));
        fireEvent.click(row(IOE), { shiftKey: true });
        expect(selectedNames()).toEqual([AOE, KNF, IOE]);
        expect(lastSelection()).toEqual([AOE, KNF, IOE]);
    });

    it('a checkbox of a selected row sets every selected row; of another row, that row', () => {
        setup();
        fireEvent.click(row(ANE));
        fireEvent.click(row(AOE), { ctrlKey: true });
        fireEvent.click(thrownBox(AOE));
        expect(lastSent()).toEqual({ type: 'setChoice', column: 'thrown', names: [ANE, AOE], value: true });
        expect(selectedNames()).toEqual([ANE, AOE]);
        fireEvent.click(thrownBox(IOE));
        expect(lastSent()).toEqual({ type: 'setChoice', column: 'thrown', names: [IOE], value: true });
    });

    it('a right-click on a row outside the selection selects it; inside, keeps the selection', () => {
        setup();
        fireEvent.click(row(ANE));
        fireEvent.click(row(AOE), { ctrlKey: true });
        fireEvent.contextMenu(row(AOE));
        expect(selectedNames()).toEqual([ANE, AOE]);
        fireEvent.contextMenu(row(IOE));
        expect(selectedNames()).toEqual([IOE]);
        expect(lastSelection()).toEqual([IOE]);
    });
});

describe('Exception Settings page: keys', () => {
    it('arrows move the selection and focus, Shift+arrow extends it', () => {
        setup();
        fireEvent.click(row(ANE));
        fireEvent.keyDown(row(ANE), { key: 'ArrowDown' });
        expect(selectedNames()).toEqual([AOE]);
        expect(document.activeElement).toBe(row(AOE));
        fireEvent.keyDown(row(AOE), { key: 'ArrowDown', shiftKey: true });
        expect(selectedNames()).toEqual([AOE, KNF]);
        fireEvent.keyDown(row(KNF), { key: 'ArrowUp' });
        expect(selectedNames()).toEqual([AOE]);
        fireEvent.keyDown(row(AOE), { key: 'ArrowUp' });
        expect(selectedNames()).toEqual([ANE]);
        // above the first type: the category row (which is not a type to select)
        fireEvent.keyDown(row(ANE), { key: 'ArrowUp' });
        expect(document.activeElement).toBe(categoryRow());
        expect(selectedNames()).toEqual([]);
    });

    it('Space toggles Break When Thrown of the selection', () => {
        setup(baseState({ settings: { overrides: { [IOE]: { thrown: true } }, custom: [] } }));
        fireEvent.click(row(IOE));
        fireEvent.keyDown(row(IOE), { key: ' ' });
        expect(lastSent()).toEqual({ type: 'setChoice', column: 'thrown', names: [IOE], value: false });
    });

    it('Delete removes the added types among the selection, nothing for the catalog\'s', () => {
        setup();
        fireEvent.click(row(IOE));
        fireEvent.keyDown(row(IOE), { key: 'Delete' });
        expect(lastSent()).toBeUndefined();
        fireEvent.click(row(MINE), { ctrlKey: true });
        fireEvent.keyDown(row(MINE), { key: 'Delete' });
        expect(lastSent()).toEqual({ type: 'remove', names: [MINE] });
        expect(selectedNames()).toEqual([IOE]);
    });
});

describe('Exception Settings page: Add, Remove, Restore to Default', () => {
    const addBox = () => screen.getByLabelText('Exception type to add') as HTMLInputElement;
    const addButton = () => screen.getAllByRole('button', { name: 'Add' }).pop() as HTMLButtonElement;

    it('Remove is enabled only with an added type selected', () => {
        setup();
        const remove = screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement;
        expect(remove.disabled).toBe(true);
        fireEvent.click(row(IOE));
        expect(remove.disabled).toBe(true);
        fireEvent.click(row(MINE));
        expect(remove.disabled).toBe(false);
        fireEvent.click(remove);
        expect(lastSent()).toEqual({ type: 'remove', names: [MINE] });
    });

    it('the add row has Cancel first and the primary Add right-most, like the other dialogs (check-ui-polish)', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        const buttons = Array.from(document.querySelectorAll('.add-row button')).map(button => `${button.textContent}${button.classList.contains('primary') ? ':primary' : ''}`);
        expect(buttons).toEqual(['Cancel', 'Add:primary']);
    });

    it('the add row\'s problem reads like VS Code\'s input validation (Light Modern\'s errorForeground on white is 3.35:1)', () => {
        setup();
        const style = document.querySelector('style')?.textContent ?? '';
        expect(style).toMatch(/\.add-row \.problem \{[^}]*color: var\(--vscode-inputValidation-errorForeground, var\(--vscode-foreground\)\)/);
        expect(style).toMatch(/\.add-row \.problem \{[^}]*background: var\(--vscode-inputValidation-errorBackground\)/);
        expect(style).not.toMatch(/\.add-row \.problem \{[^}]*errorForeground\)/);
    });

    it('the notes are in the description colour without opacity (the link in them was 4.21:1 in Light Modern)', () => {
        setup();
        const style = document.querySelector('style')?.textContent ?? '';
        expect(style).toMatch(/p\.note \{[^}]*opacity: 1;[^}]*color: var\(--vscode-descriptionForeground\)/);
    });

    it('the add row refuses names that are not type names, and adds with Enter', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(document.activeElement).toBe(addBox());
        expect(addButton().disabled).toBe(true);
        fireEvent.change(addBox(), { target: { value: 'not a type' } });
        expect(screen.getByText('Enter the full type name, such as System.InvalidOperationException.')).toBeTruthy();
        expect(addButton().disabled).toBe(true);
        fireEvent.keyDown(addBox(), { key: 'Enter' });
        expect(lastSent()).toBeUndefined();
        fireEvent.change(addBox(), { target: { value: ' My.New+Inner ' } });
        expect(addButton().disabled).toBe(false);
        fireEvent.keyDown(addBox(), { key: 'Enter' });
        expect(lastSent()).toEqual({ type: 'add', name: 'My.New+Inner' });
        expect(screen.queryByLabelText('Exception type to add')).toBeNull();
        expect(lastSelection()).toEqual(['My.New+Inner']);
    });

    it('the add row closes with Escape or Cancel, sending nothing', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        fireEvent.change(addBox(), { target: { value: 'My.E' } });
        fireEvent.keyDown(addBox(), { key: 'Escape' });
        expect(screen.queryByLabelText('Exception type to add')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByLabelText('Exception type to add')).toBeNull();
        expect(lastSent()).toBeUndefined();
    });

    it('the Add button of the row adds and clears the search', () => {
        setup();
        fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'argument' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        fireEvent.change(addBox(), { target: { value: 'My.E' } });
        fireEvent.click(addButton());
        expect(lastSent()).toEqual({ type: 'add', name: 'My.E' });
        expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('');
    });

    it('scrolls to the added type once the host\'s list has it', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        fireEvent.change(addBox(), { target: { value: 'My.E' } });
        fireEvent.keyDown(addBox(), { key: 'Enter' });
        send({ type: 'state', state: baseState({ catalog: [...CATALOG, 'My.E'], settings: { overrides: { 'My.E': { thrown: true } }, custom: [MINE, 'My.E'] } }) });
        expect(scrolled.some(text => text.includes('My.E'))).toBe(true);
        expect(row('My.E').getAttribute('aria-selected')).toBe('true');
    });

    it('Restore to Default asks the host', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'Restore to Default' }));
        expect(lastSent()).toEqual({ type: 'restoreDefaults' });
    });
});

describe('Exception Settings page: stopped on an exception', () => {
    it('selects the stopped type\'s row, clears the search, unfolds and scrolls to it', () => {
        setup();
        fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'argument' } });
        fireEvent.click(screen.getByRole('button', { name: '▾' }));
        send({ type: 'state', state: baseState({ stoppedOn: KNF }) });
        expect(selectedNames()).toEqual([KNF]);
        expect(screen.getByRole('status').textContent).toBe(`Stopped on ${KNF}.`);
        expect(row(KNF).className).toContain('stopped');
        expect(scrolled.some(text => text.includes(KNF))).toBe(true);
        expect(lastSelection()).toEqual([KNF]);
    });
});

describe('Exception Settings page: one Tab stop, a tree by keyboard (#202)', () => {
    it('is a tree grid: the category is level 1 and expanded, the types level 2 and selectable', () => {
        setup();
        expect(screen.getByRole('treegrid', { name: 'Exception Settings' }).getAttribute('aria-multiselectable')).toBe('true');
        expect(categoryRow().getAttribute('aria-level')).toBe('1');
        expect(categoryRow().getAttribute('aria-expanded')).toBe('true');
        expect(row(IOE).getAttribute('aria-level')).toBe('2');
        expect(row(IOE).getAttribute('aria-selected')).toBe('false');
    });

    it('the whole tree is one Tab stop (the category row first, then the row last moved to); its checkboxes and twisty are not stops', () => {
        setup();
        expect(tabStops()).toEqual([categoryRow()]);
        fireEvent.click(row(KNF));
        expect(tabStops()).toEqual([row(KNF)]);
        fireEvent.keyDown(row(KNF), { key: 'ArrowDown' });
        expect(tabStops()).toEqual([row(IOE)]);
    });

    it('a click on a checkbox ticks it and leaves the focus on its row', () => {
        setup();
        const box = thrownBox(AOE);
        expect(fireEvent.mouseDown(box)).toBe(false);
        fireEvent.click(box);
        expect(lastSent()).toEqual({ type: 'setChoice', column: 'thrown', names: [AOE], value: true });
        expect(document.activeElement).toBe(row(AOE));
        expect(tabStops()).toEqual([row(AOE)]);
    });

    it('Right on the category opens it, then goes to its first type; Left goes back to the category, then closes it', () => {
        setup();
        categoryRow().focus();
        fireEvent.keyDown(categoryRow(), { key: 'ArrowLeft' });
        expect(screen.queryByText(IOE)).toBeNull();
        expect(categoryRow().getAttribute('aria-expanded')).toBe('false');
        fireEvent.keyDown(categoryRow(), { key: 'ArrowRight' });
        expect(screen.getByText(IOE)).toBeTruthy();
        fireEvent.keyDown(categoryRow(), { key: 'ArrowRight' });
        expect(document.activeElement).toBe(row(ANE));
        expect(selectedNames()).toEqual([ANE]);
        fireEvent.keyDown(row(ANE), { key: 'ArrowLeft' });
        expect(document.activeElement).toBe(categoryRow());
        fireEvent.keyDown(categoryRow(), { key: 'ArrowLeft' });
        expect(screen.queryByText(IOE)).toBeNull();
    });

    it('Home, End, Page Up and Page Down move to the ends (the category is the first row)', () => {
        setup();
        fireEvent.click(row(KNF));
        fireEvent.keyDown(row(KNF), { key: 'End' });
        expect(document.activeElement).toBe(row(MINE));
        fireEvent.keyDown(row(MINE), { key: 'Home' });
        expect(document.activeElement).toBe(categoryRow());
        fireEvent.keyDown(categoryRow(), { key: 'PageDown' });
        expect(document.activeElement).toBe(row(MINE));
        fireEvent.keyDown(row(MINE), { key: 'PageUp' });
        expect(document.activeElement).toBe(categoryRow());
    });

    it('Ctrl+Down moves only the focus; Space then ticks the focused type', () => {
        setup();
        fireEvent.click(row(ANE));
        fireEvent.keyDown(row(ANE), { key: 'ArrowDown', ctrlKey: true });
        expect(document.activeElement).toBe(row(AOE));
        expect(selectedNames()).toEqual([ANE]);
        fireEvent.keyDown(row(AOE), { key: ' ' });
        expect(lastSent()).toEqual({ type: 'setChoice', column: 'thrown', names: [AOE], value: true });
    });

    it('Space on the category ticks every type: on from empty or mixed, off from checked', () => {
        setup();
        categoryRow().focus();
        fireEvent.keyDown(categoryRow(), { key: ' ' });
        expect(lastSent()).toEqual({ type: 'setAll', column: 'thrown', value: true });
        send({ type: 'state', state: baseState({ settings: { allThrown: true, overrides: {}, custom: [] } }) });
        fireEvent.keyDown(categoryRow(), { key: ' ' });
        expect(lastSent()).toEqual({ type: 'setAll', column: 'thrown', value: false });
    });

    it('typing the start of a name goes to the type', () => {
        vi.useFakeTimers();
        try {
            setup();
            categoryRow().focus();
            for (const key of 'my') {
                fireEvent.keyDown(document.activeElement!, { key });
            }
            expect(document.activeElement).toBe(row(MINE));
            expect(selectedNames()).toEqual([MINE]);
            vi.advanceTimersByTime(2000);
            for (const key of 'system.c') {
                fireEvent.keyDown(document.activeElement!, { key });
            }
            expect(document.activeElement).toBe(row(KNF));
            expect(lastSent()).toBeUndefined();
        } finally {
            vi.useRealTimers();
        }
    });

    it('when the focused type is filtered out, the Tab stop goes back to the category', () => {
        setup();
        fireEvent.click(row(KNF));
        fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'argument' } });
        expect(tabStops()).toEqual([categoryRow()]);
    });
});

describe('the contract with ExceptionSettingsPanel', () => {
    requestContract(exceptionSettingsRequests, {
        ready: { type: 'ready' },
        setChoice: { type: 'setChoice', column: 'thrown', names: [IOE], value: true },
        setAll: { type: 'setAll', column: 'userUnhandled', value: false },
        add: { type: 'add', name: MINE },
        remove: { type: 'remove', names: [MINE] },
        restoreDefaults: { type: 'restoreDefaults' },
        openBreakpoints: { type: 'openBreakpoints' },
        select: { type: 'select', names: [ANE, AOE] },
    });
    pageContract<ExceptionSettingsMessage>({
        state: { type: 'state', state: baseState() },
        error: { type: 'error', message: 'The settings could not be written.' },
    }, () => {
        render(<App api={{ postMessage: () => undefined }} />);
        send({ type: 'state', state: baseState() });
    });
});
