import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/openapi-view/App';
import { DEFAULT_OPENAPI_SETTINGS, OpenApiFormInit, OpenApiFormRequest } from '../../../../types/openApiReference';

const addInit: OpenApiFormInit = { mode: 'add', projectName: 'Client', source: { kind: 'url', value: '' }, settings: { ...DEFAULT_OPENAPI_SETTINGS, namespace: 'Client' } };
const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

function setup(payload?: OpenApiFormInit) {
    const sent: OpenApiFormRequest[] = [];
    render(<App api={{ postMessage: (request: OpenApiFormRequest) => sent.push(request) }} />);
    if (payload) {
        send({ type: 'init', payload });
    }
    return sent;
}
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const finish = () => screen.getByRole('button', { name: 'Finish' }) as HTMLButtonElement;
const saves = (sent: OpenApiFormRequest[]) => sent.filter(request => request.type === 'save');

describe('OpenAPI form', () => {
    it('Add: a URL, namespace, class name, language and options go out with Finish', () => {
        const sent = setup(addInit);
        expect(sent[0]).toEqual({ type: 'ready' });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Add OpenAPI Reference: Client');
        expect(finish().disabled).toBe(true);
        fireEvent.change(input('URL'), { target: { value: 'https://x/swagger.json' } });
        fireEvent.change(input('Class name for the generated code'), { target: { value: 'PetsClient' } });
        fireEvent.change(input('Additional options for code generation'), { target: { value: '/JsonLibrary:SystemTextJson' } });
        fireEvent.click(finish());
        expect(saves(sent)).toEqual([{
            type: 'save', source: { kind: 'url', value: 'https://x/swagger.json' },
            settings: { namespace: 'Client', className: 'PetsClient', codeGenerator: 'NSwagCSharp', options: '/JsonLibrary:SystemTextJson' },
        }]);
    });

    it('File: Browse... asks the host, the chosen path is the source', () => {
        const sent = setup(addInit);
        fireEvent.click(screen.getByLabelText('From a file'));
        fireEvent.click(screen.getByRole('button', { name: 'Browse...' }));
        expect(sent).toContainEqual({ type: 'browse' });
        send({ type: 'browsed', path: '/specs/pets.yaml' });
        fireEvent.click(finish());
        expect(saves(sent)[0]).toEqual(expect.objectContaining({ source: { kind: 'file', value: '/specs/pets.yaml' } }));
    });

    it('wrong values are said and keep Finish off', () => {
        setup(addInit);
        fireEvent.change(input('URL'), { target: { value: 'ftp://x' } });
        expect(screen.getByText('Enter an http(s) URL')).toBeTruthy();
        fireEvent.change(input('URL'), { target: { value: 'https://x/a.json' } });
        fireEvent.change(input('Namespace for the generated code'), { target: { value: '1x' } });
        expect(screen.getByText('Not a valid namespace')).toBeTruthy();
        expect(finish().disabled).toBe(true);
        fireEvent.change(input('Namespace for the generated code'), { target: { value: '' } });
        fireEvent.change(input('Class name for the generated code'), { target: { value: 'a b' } });
        expect(screen.getByText('Not a valid class name')).toBeTruthy();
        fireEvent.change(input('Class name for the generated code'), { target: { value: '{controller}Client' } });
        expect(finish().disabled).toBe(false);
    });

    it('an error from the host shows; busy disables the buttons; Finish posts once until then', () => {
        const sent = setup(addInit);
        fireEvent.change(input('URL'), { target: { value: 'https://x/a.json' } });
        fireEvent.click(finish());
        fireEvent.click(finish());
        expect(saves(sent)).toHaveLength(1);
        send({ type: 'busy', busy: true });
        expect((screen.getByRole('button', { name: 'Adding...' }) as HTMLButtonElement).disabled).toBe(true);
        send({ type: 'error', message: 'a.json is already an OpenAPI reference of Client.' });
        send({ type: 'busy', busy: false });
        expect(screen.getByRole('alert').textContent).toBe('a.json is already an OpenAPI reference of Client.');
        fireEvent.click(finish());
        expect(saves(sent)).toHaveLength(2);
    });

    it('Configure: the source is shown, not edited; TypeScript can be chosen', () => {
        const sent = setup({
            mode: 'configure', projectName: 'Client', documentName: 'pets.json', source: { kind: 'url', value: 'https://x/pets.json' },
            settings: { namespace: 'A', className: '', codeGenerator: 'NSwagCSharp', options: '' },
        });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Configure OpenAPI Reference: pets.json');
        expect(input('URL').readOnly).toBe(true);
        expect(screen.queryByRole('button', { name: 'Browse...' })).toBeNull();
        fireEvent.click(screen.getByRole('combobox', { name: 'Code generation language' }));
        fireEvent.click(screen.getAllByRole('option').find(option => option.textContent === 'TypeScript')!);
        fireEvent.click(finish());
        expect(saves(sent)[0]).toEqual(expect.objectContaining({ settings: { namespace: 'A', className: '', codeGenerator: 'NSwagTypeScript', options: '' } }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(sent).toContainEqual({ type: 'cancel' });
    });
});
