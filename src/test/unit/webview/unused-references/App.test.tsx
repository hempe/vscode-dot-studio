import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../../../webview/unused-references/App';
import { UnusedReferencesMessage, UnusedReferencesRequest, unusedReferencesRequests, UnusedReferencesState } from '../../../../types/unusedReferences';
import { pageContract, requestContract } from '../../helpers/contractTest';

const STATE: UnusedReferencesState = {
    projectName: 'App',
    rows: [
        { id: 'package:Humanizer.Core', name: 'Humanizer.Core', kind: 'package', action: 'remove' },
        { id: 'package:StyleCop.Analyzers', name: 'StyleCop.Analyzers', kind: 'package', action: 'keep', reason: 'Brings analyzers or source generators, which the compiler runs.' },
        { id: 'project:/src/Lib/Lib.csproj', name: 'Lib', kind: 'project', action: 'remove' },
    ],
};

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

function setup(state?: UnusedReferencesState) {
    const sent: UnusedReferencesRequest[] = [];
    render(<App api={{ postMessage: (request: UnusedReferencesRequest) => sent.push(request) }} />);
    if (state) {
        send({ type: 'state', state });
    }
    return sent;
}

const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent));

describe('Remove Unused References App', () => {
    it('posts ready and lists the references with their type, action and why one is kept', () => {
        const sent = setup(STATE);

        expect(sent).toEqual([{ type: 'ready' }]);
        expect(rows()).toEqual([
            ['Humanizer.Core', 'Package', 'Remove', ''],
            ['StyleCop.Analyzers', 'Package', 'Keep', 'Brings analyzers or source generators, which the compiler runs.'],
            ['Lib', 'Project', 'Remove', ''],
        ]);
        expect(screen.getByText(/These references of App are not used by its code/)).toBeTruthy();
    });

    it('Apply posts the references whose action is Remove, after the user changed some', () => {
        const sent = setup(STATE);
        fireEvent.click(screen.getByRole('combobox', { name: 'Lib action' }));
        fireEvent.click(screen.getAllByRole('option').find(option => option.textContent === 'Keep')!);
        fireEvent.click(screen.getByRole('combobox', { name: 'StyleCop.Analyzers action' }));
        fireEvent.click(screen.getAllByRole('option').find(option => option.textContent === 'Remove')!);

        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        expect(sent[sent.length - 1]).toEqual({ type: 'apply', remove: ['package:Humanizer.Core', 'package:StyleCop.Analyzers'] });
        expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('Cancel posts cancel; an error is shown and Apply works again', () => {
        const sent = setup(STATE);
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        send({ type: 'error', message: 'App.csproj is read-only.' });

        expect(screen.getByRole('alert').textContent).toBe('App.csproj is read-only.');
        expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(sent[sent.length - 1]).toEqual({ type: 'cancel' });
    });

    requestContract(unusedReferencesRequests, {
        ready: { type: 'ready' },
        apply: { type: 'apply', remove: ['package:Humanizer.Core'] },
        cancel: { type: 'cancel' },
    });
    pageContract<UnusedReferencesMessage>({
        state: { type: 'state', state: STATE },
        error: { type: 'error', message: 'App.csproj is read-only.' },
    }, () => { setup(); });
});
