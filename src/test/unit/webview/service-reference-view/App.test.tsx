import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/service-reference-view/App';
import { ServiceReferenceConfigInit, ServiceReferenceConfigRequest } from '../../../../types/serviceReferenceConfig';
import { ServiceReferenceSettings } from '../../../../types/serviceReferenceOptions';
import { serviceReferenceConfigRequests, ServiceReferenceConfigMessage } from '../../../../types/serviceReferenceConfig';
import { pageContract, requestContract } from '../../helpers/contractTest';

const settings = (change: Partial<ServiceReferenceSettings> = {}): ServiceReferenceSettings => ({
    address: 'Cards.wsdl', namespace: 'Client.Cards', internalAccess: false, sync: false, messageContract: false,
    collectionType: 'System.Array', dictionaryType: 'System.Collections.Generic.Dictionary`2', typeReuseMode: 'None', references: [],
    ...change,
});
const init = (change: Partial<ServiceReferenceSettings> = {}, reusable: ServiceReferenceConfigInit['reusable'] = [
    { identity: 'Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}', label: 'Newtonsoft.Json', kind: 'package' },
    { identity: '/src/Client/bin/Debug/net10.0/Contracts.dll', label: 'Contracts', kind: 'project' },
]): ServiceReferenceConfigInit => ({ name: 'Cards', projectName: 'Client', settings: settings(change), reusable });

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

function setup(payload?: ServiceReferenceConfigInit) {
    const sent: ServiceReferenceConfigRequest[] = [];
    render(<App api={{ postMessage: (request: ServiceReferenceConfigRequest) => sent.push(request) }} />);
    if (payload) {
        send({ type: 'init', payload });
    }
    return sent;
}
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const finish = () => screen.getByRole('button', { name: 'Finish' }) as HTMLButtonElement;
const saved = (sent: ServiceReferenceConfigRequest[]) => sent.filter(r => r.type === 'save').map(r => (r as { settings: ServiceReferenceSettings }).settings);
const choose = (label: string, option: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: label }));
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent === option)!);
};

describe('Configure Service Reference App', () => {
    it('asks for the values and shows them', () => {
        const sent = setup(init({ address: 'https://x/S.svc?wsdl', internalAccess: true, sync: true, messageContract: true, collectionType: 'System.Collections.Generic.List`1' }));
        expect(sent[0]).toEqual({ type: 'ready' });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Configure Service Reference: Cards');
        expect(input('Address').value).toBe('https://x/S.svc?wsdl');
        expect(input('Namespace').value).toBe('Client.Cards');
        expect(input('Always generate message contracts').checked).toBe(true);
        expect(input('Generate Synchronous Operations').checked).toBe(true);
        expect(screen.getByRole('combobox', { name: 'Access level for generated classes' }).textContent).toContain('Internal');
        expect(screen.getByRole('combobox', { name: 'Collection type' }).textContent).toContain('System.Collections.Generic.List`1');
        expect(screen.getByRole('combobox', { name: 'Dictionary collection type' }).textContent).toContain('System.Collections.Generic.Dictionary`2');
    });

    it('Finish posts the values once (Enter and a second click while it runs do not post again)', () => {
        const sent = setup(init());
        fireEvent.change(input('Namespace'), { target: { value: 'New.Ns' } });
        fireEvent.keyDown(input('Namespace'), { key: 'Enter' });
        fireEvent.click(finish());
        expect(saved(sent)).toEqual([settings({ namespace: 'New.Ns' })]);
        send({ type: 'busy', busy: true });
        expect((screen.getByRole('button', { name: 'Updating...' }) as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    });

    it('after a failure the error shows and Finish works again', () => {
        const sent = setup(init());
        fireEvent.click(finish());
        send({ type: 'busy', busy: true });
        send({ type: 'error', message: 'Updating service reference Cards failed.' });
        send({ type: 'busy', busy: false });
        expect(screen.getByRole('alert').textContent).toBe('Updating service reference Cards failed.');
        fireEvent.click(finish());
        expect(saved(sent)).toHaveLength(2);
    });

    it.each([
        ['an empty address', { address: ' ' }, 'Enter the address of the service description (WSDL).'],
        ['a URL that is not http(s)', { address: 'ftp://x/a.wsdl' }, 'Enter an http(s) URL'],
        ['an invalid namespace', { namespace: 'a b' }, 'Not a valid namespace'],
    ])('%s: says why and Finish is disabled', (_name, change, problem) => {
        const sent = setup(init());
        for (const [key, value] of Object.entries(change)) {
            fireEvent.change(input(key === 'address' ? 'Address' : 'Namespace'), { target: { value } });
        }
        expect(screen.getByText(problem)).toBeTruthy();
        expect(finish().disabled).toBe(true);
        fireEvent.keyDown(input('Namespace'), { key: 'Enter' });
        expect(saved(sent)).toEqual([]);
    });

    it('Browse... asks the host and the picked file fills the address', () => {
        const sent = setup(init());
        fireEvent.click(screen.getByRole('button', { name: 'Browse...' }));
        expect(sent).toContainEqual({ type: 'browse' });
        send({ type: 'browsed', path: '/w/New.wsdl' });
        expect(input('Address').value).toBe('/w/New.wsdl');
    });

    it('flags, access level and the types go into the posted values', () => {
        const sent = setup(init());
        fireEvent.click(input('Always generate message contracts'));
        fireEvent.click(input('Generate Synchronous Operations'));
        choose('Access level for generated classes', 'Internal');
        choose('Collection type', 'System.Collections.Generic.List`1');
        choose('Dictionary collection type', 'System.Collections.Hashtable');
        fireEvent.click(finish());
        expect(saved(sent)[0]).toEqual(settings({
            messageContract: true, sync: true, internalAccess: true,
            collectionType: 'System.Collections.Generic.List`1', dictionaryType: 'System.Collections.Hashtable',
        }));
    });

    it('a stored type Visual Studio does not offer is listed first', () => {
        setup(init({ collectionType: 'My.FancyList`1' }));
        fireEvent.click(screen.getByRole('combobox', { name: 'Collection type' }));
        expect(screen.getAllByRole('option')[0].textContent).toBe('My.FancyList`1');
    });

    it('the lists offer the types dotnet-svcutil can use; a stored other one stays as an extra choice', () => {
        setup(init({ dictionaryType: 'System.Collections.Generic.SortedDictionary`2' }));
        fireEvent.click(screen.getByRole('combobox', { name: 'Collection type' }));
        expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual([
            'System.Array', 'System.Collections.Generic.List`1', 'System.Collections.ObjectModel.Collection`1', 'System.Collections.ArrayList',
        ]);
        fireEvent.click(screen.getByRole('combobox', { name: 'Collection type' }));
        fireEvent.click(screen.getByRole('combobox', { name: 'Dictionary collection type' }));
        expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual([
            'System.Collections.Generic.SortedDictionary`2', 'System.Collections.Generic.Dictionary`2', 'System.Collections.Hashtable',
        ]);
    });

    describe('type reuse', () => {
        const reuse = () => input('Reuse types in referenced assemblies');
        const all = () => input('Reuse types in all referenced assemblies');
        const specified = () => input('Reuse types in specified referenced assemblies:');
        const listed = (label: string) => input(label);

        it('off (None): the modes and the list are disabled', () => {
            setup(init());
            expect(reuse().checked).toBe(false);
            expect(all().disabled && specified().disabled).toBe(true);
            expect(listed('Newtonsoft.Json').disabled).toBe(true);
        });

        it('on: All when nothing was picked; All checks the whole list, disabled', () => {
            const sent = setup(init());
            fireEvent.click(reuse());
            expect(all().checked).toBe(true);
            expect(listed('Newtonsoft.Json').checked && listed('Contracts').checked).toBe(true);
            expect(listed('Contracts').disabled).toBe(true);
            fireEvent.click(finish());
            expect(saved(sent)[0]).toMatchObject({ typeReuseMode: 'All' });
        });

        it('Specified: the checked entries are posted', () => {
            const sent = setup(init({ typeReuseMode: 'All' }));
            fireEvent.click(specified());
            expect(listed('Contracts').disabled).toBe(false);
            fireEvent.click(listed('Contracts'));
            fireEvent.click(finish());
            expect(saved(sent)[0]).toMatchObject({ typeReuseMode: 'Specified', references: ['/src/Client/bin/Debug/net10.0/Contracts.dll'] });
        });

        it('Specified stored: its entries are checked; off and on again comes back to Specified', () => {
            const sent = setup(init({ typeReuseMode: 'Specified', references: ['Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}'] }));
            expect(specified().checked).toBe(true);
            expect(listed('Newtonsoft.Json').checked).toBe(true);
            expect(listed('Contracts').checked).toBe(false);
            fireEvent.click(reuse());
            fireEvent.click(reuse());
            expect(specified().checked).toBe(true);
            fireEvent.click(listed('Newtonsoft.Json'));
            fireEvent.click(finish());
            expect(saved(sent)[0]).toMatchObject({ typeReuseMode: 'Specified', references: [] });
        });

        it('a project without packages or projects says so', () => {
            setup(init({}, []));
            expect(screen.getByText('The project references no packages or projects.')).toBeTruthy();
        });
    });

    it('Cancel asks the host to close', () => {
        const sent = setup(init());
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(sent).toContainEqual({ type: 'cancel' });
    });

    it('an error before the values came is shown instead of the form', () => {
        setup();
        send({ type: 'error', message: 'ConnectedService.json could not be read' });
        expect(screen.getByRole('alert').textContent).toBe('ConnectedService.json could not be read');
    });
});

describe('the contract with ServiceReferenceConfigPanel', () => {
    requestContract(serviceReferenceConfigRequests, {
        ready: { type: 'ready' },
        browse: { type: 'browse' },
        save: { type: 'save', settings: settings() },
        cancel: { type: 'cancel' },
    });
    pageContract<ServiceReferenceConfigMessage>({
        init: { type: 'init', payload: init() },
        browsed: { type: 'browsed', path: '/repo/Service.wsdl' },
        busy: { type: 'busy', busy: true },
        error: { type: 'error', message: 'dotnet-svcutil failed.' },
    }, () => { setup(); });
});
