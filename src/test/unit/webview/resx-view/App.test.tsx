import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/resx-view/App';
import type { ResxRequest, ResxState } from '../../../../types/resx';
import { resxRequests, ResxMessage } from '../../../../types/resx';
import { pageContract, requestContract } from '../../helpers/contractTest';

const state = (names: string[]): ResxState => ({
    neutral: 'Strings.resx', opened: 'Strings.resx', cultures: [], unsaved: [],
    rows: names.map(name => ({ name, value: name, readOnly: false, cultures: {}, inNeutral: true })),
});

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

function setup() {
    const sent: ResxRequest[] = [];
    render(<App api={{ postMessage: (r: ResxRequest) => sent.push(r) }} />);
    send({ type: 'state', state: state(['Hello']) });
    fireEvent.change(input('New name'), { target: { value: ' Bye ' } });
    fireEvent.change(input('New value'), { target: { value: 'Goodbye' } });
    fireEvent.change(input('New comment'), { target: { value: 'farewell' } });
    fireEvent.click(screen.getByText('Add'));
    return sent;
}

describe('Resx editor add row', () => {
    it('keeps the typed text when the add is refused (duplicate or empty name)', () => {
        const sent = setup();
        expect(sent[sent.length - 1]).toEqual({ type: 'add', name: ' Bye ', value: 'Goodbye', comment: 'farewell' });
        send({ type: 'refused', message: 'Bye already exists.' });
        expect([input('New name').value, input('New value').value, input('New comment').value]).toEqual([' Bye ', 'Goodbye', 'farewell']);
    });

    it('keeps the typed text of a name the table already has (refused as duplicate), even when the next state comes', () => {
        const sent: ResxRequest[] = [];
        render(<App api={{ postMessage: (r: ResxRequest) => sent.push(r) }} />);
        send({ type: 'state', state: state(['Hello']) });
        fireEvent.change(input('New name'), { target: { value: 'hello' } });
        fireEvent.click(screen.getByText('Add'));
        send({ type: 'refused', message: 'hello already exists.' });
        send({ type: 'state', state: state(['Hello']) });
        expect(input('New name').value).toBe('hello');
    });

    it('clears the fields once the new name is in the table', () => {
        setup();
        send({ type: 'state', state: state(['Hello', 'Bye']) });
        expect([input('New name').value, input('New value').value, input('New comment').value]).toEqual(['', '', '']);
    });
});

describe('Resx editor table', () => {
    const full: ResxState = {
        neutral: 'Strings.resx', opened: 'Strings.de.resx', cultures: ['de', 'fr'], unsaved: ['Strings.fr.resx'], designer: 'Strings.Designer.cs',
        rows: [
            { name: 'Hello', value: 'Hello', comment: 'Greeting', readOnly: false, cultures: { de: 'Hallo', fr: undefined }, inNeutral: true },
            { name: 'Logo', value: 'logo.png', readOnly: true, kind: 'logo.png', cultures: { de: undefined, fr: 'x' }, inNeutral: true },
            { name: 'Orphan', readOnly: false, cultures: { de: 'Waise', fr: undefined }, inNeutral: false },
        ],
    };

    function open(initial: ResxState = full) {
        const sent: ResxRequest[] = [];
        render(<App api={{ postMessage: (r: ResxRequest) => sent.push(r) }} />);
        expect(sent).toEqual([{ type: 'ready' }]);
        send({ type: 'state', state: initial });
        sent.length = 0;
        return sent;
    }
    const cell = (testId: string) => screen.getByTestId(testId) as HTMLTextAreaElement;

    it('shows the cultures with their names, the counts, the unsaved culture files and the Designer note', () => {
        document.documentElement.lang = 'en';
        open();
        expect(screen.getByTestId('culture-de').textContent).toBe('deGerman');
        expect(screen.getByText(/Neutral language and de, fr/)).toBeTruthy();
        expect(screen.getByText(/3 resources · 1 resource with missing translations/)).toBeTruthy();
        expect(screen.getByText('Also changed, saved with Strings.de.resx: Strings.fr.resx')).toBeTruthy();
        expect(screen.getByText(/Strings.Designer.cs is not written by this editor/)).toBeTruthy();
        // A missing translation is marked; a read-only entry shows its kind, its name and comment are not editable
        expect(cell('value-Hello-fr').placeholder).toBe('No value');
        expect(screen.queryByTestId('name-Logo')).toBeNull();
        // Its kind where the file has it (neutral, fr), nothing where it has none (de)
        expect(screen.getAllByText('logo.png')).toHaveLength(2);
        // A name only culture files have: no neutral value
        expect(cell('value-Orphan-neutral').placeholder).toBe('Not in the neutral file');
        expect(screen.queryByTestId('comment-Orphan')).toBeNull();
    });

    it('a file without culture files says how they are named; one resource is counted as one', () => {
        open({ neutral: 'Strings.resx', opened: 'Strings.resx', cultures: [], unsaved: [], rows: [{ name: 'A', value: 'a', readOnly: false, cultures: {}, inNeutral: true }] });
        expect(screen.getByText('No culture files (such as Strings.de.resx)')).toBeTruthy();
        expect(screen.getByText('1 resource')).toBeTruthy();
        expect(screen.queryByText('Missing translations only')).toBeNull();
        expect(screen.getByText(/Strings.Designer.cs is not written/)).toBeTruthy();
    });

    it('a cell is written on Enter or blur when it changed; Shift+Enter is a new line; Escape goes back', () => {
        const sent = open();
        const de = cell('value-Hello-de');
        fireEvent.change(de, { target: { value: 'Servus' } });
        fireEvent.keyDown(de, { key: 'Enter', shiftKey: true });
        expect(sent).toEqual([]);
        fireEvent.keyDown(de, { key: 'Enter' });
        fireEvent.blur(de);
        expect(sent).toEqual([{ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' }]);

        const neutral = cell('value-Hello-neutral');
        fireEvent.blur(neutral);
        expect(sent).toHaveLength(1);
        fireEvent.change(neutral, { target: { value: 'Hi' } });
        fireEvent.keyDown(neutral, { key: 'Escape' });
        fireEvent.blur(neutral);
        expect(neutral.value).toBe('Hello');
        expect(sent).toHaveLength(1);

        // After an Escape the next change is written again
        fireEvent.change(neutral, { target: { value: 'Hi' } });
        fireEvent.blur(neutral);
        expect(sent[1]).toEqual({ type: 'setValue', name: 'Hello', culture: '', value: 'Hi' });
    });

    it('rename, comment, remove, Add Language and Open XML send their requests', () => {
        const sent = open();
        const name = screen.getByTestId('name-Hello') as HTMLInputElement;
        fireEvent.change(name, { target: { value: 'Greeting' } });
        fireEvent.keyDown(name, { key: 'Enter', shiftKey: true });
        fireEvent.blur(name);
        const comment = cell('comment-Hello');
        fireEvent.change(comment, { target: { value: 'Shown first' } });
        fireEvent.blur(comment);
        fireEvent.click(screen.getByLabelText('Remove Logo'));
        fireEvent.click(screen.getByText('Add Language...'));
        fireEvent.click(screen.getByText('Open XML'));
        expect(sent).toEqual([
            { type: 'rename', name: 'Hello', newName: 'Greeting' },
            { type: 'setComment', name: 'Hello', comment: 'Shown first' },
            { type: 'remove', name: 'Logo' },
            { type: 'addCulture' },
            { type: 'openXml' },
        ]);
    });

    it('a refused change shows why and puts the cells back; the next request clears the message', () => {
        const sent = open();
        const de = cell('value-Hello-de');
        fireEvent.change(de, { target: { value: '' } });
        fireEvent.blur(de);
        send({ type: 'refused', message: 'Not allowed.' });
        expect(screen.getByRole('alert').textContent).toBe('Not allowed.');
        expect(cell('value-Hello-de').value).toBe('Hallo');
        fireEvent.click(screen.getByText('Open XML'));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(sent).toHaveLength(2);
    });

    it('filters by name, value, comment or translation, and by missing translations', () => {
        open();
        const rows = () => screen.queryAllByTestId(/^row-/).map(row => row.getAttribute('data-testid'));
        fireEvent.change(screen.getByLabelText('Filter'), { target: { value: ' WAISE ' } });
        expect(rows()).toEqual(['row-Orphan']);
        fireEvent.change(screen.getByLabelText('Filter'), { target: { value: 'greet' } });
        expect(rows()).toEqual(['row-Hello']);
        fireEvent.change(screen.getByLabelText('Filter'), { target: { value: '' } });
        fireEvent.click(screen.getByLabelText('Missing translations only'));
        // Read-only entries and names only culture files have are not missing translations
        expect(rows()).toEqual(['row-Hello']);
    });

    it('a file that cannot be read shows the error and no add row', () => {
        open({ ...full, rows: [], error: 'Strings.de.resx could not be read: line 3' });
        expect(screen.getByRole('alert').textContent).toBe('Strings.de.resx could not be read: line 3');
        expect(screen.queryByLabelText('New name')).toBeNull();
    });

    it('Enter in the add row adds (Shift+Enter does not)', () => {
        const sent = open();
        fireEvent.change(input('New name'), { target: { value: 'New' } });
        fireEvent.keyDown(input('New comment'), { key: 'Enter', shiftKey: true });
        expect(sent).toEqual([]);
        fireEvent.keyDown(input('New value'), { key: 'Enter' });
        expect(sent).toEqual([{ type: 'add', name: 'New', value: '', comment: '' }]);
    });
});

describe('the contract with ResxEditorProvider', () => {
    requestContract(resxRequests, {
        ready: { type: 'ready' },
        setValue: { type: 'setValue', name: 'Hello', culture: '', value: 'Hi' },
        setComment: { type: 'setComment', name: 'Hello', comment: 'greeting' },
        add: { type: 'add', name: 'Bye', value: 'Goodbye', comment: '' },
        rename: { type: 'rename', name: 'Bye', newName: 'Farewell' },
        remove: { type: 'remove', name: 'Farewell' },
        addCulture: { type: 'addCulture' },
        openXml: { type: 'openXml' },
    });
    pageContract<ResxMessage>({
        state: { type: 'state', state: state(['Hello', 'Bye']) },
        refused: { type: 'refused', message: 'The name is taken.' },
    }, () => {
        render(<App api={{ postMessage: () => undefined }} />);
        send({ type: 'state', state: state(['Hello']) });
    });
});
