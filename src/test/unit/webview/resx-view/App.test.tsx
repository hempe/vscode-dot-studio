import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/resx-view/App';
import type { ResxRequest, ResxState } from '../../../../types/resx';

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
