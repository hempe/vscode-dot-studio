import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../../../webview/options-view/App';
import type { OptionSetting, OptionsRequest, OptionsState } from '../../../../types/options';
import { optionsRequests, OptionsMessage } from '../../../../types/options';
import { pageContract, requestContract } from '../../helpers/contractTest';

const SETTINGS: OptionSetting[] = [
    {
        key: 'shinobi.solutionExplorer.previewSelectedItems', title: 'Preview Selected Items', page: ['Projects and Solutions', 'General'],
        control: 'boolean', description: 'Show the file in the *preview* tab, see `#shinobi.solutionExplorer.fileNesting#` <img src=x onerror=alert(1)>',
        nullable: false, userOnly: false, default: true, inspect: { defaultValue: true },
    },
    {
        key: 'shinobi.solutionExplorer.location', title: 'Solution Explorer location', page: ['Projects and Solutions', 'General'],
        control: 'enum', description: 'Where it is', choices: [{ value: 'sidebar', description: 'Left' }, { value: 'explorer', description: 'In the Explorer' }],
        nullable: false, userOnly: false, default: 'sidebar', inspect: { defaultValue: 'sidebar', globalValue: 'explorer' },
    },
    {
        key: 'shinobi.build.maxCpuCount', title: 'Maximum number of parallel project builds', page: ['Projects and Solutions', 'Build and Run'],
        control: 'number', integer: true, description: 'CPUs', minimum: 1, nullable: true, userOnly: false, default: null, inspect: { defaultValue: null },
    },
    {
        key: 'shinobi.refactorings.disabled', title: 'Refactorings turned off', page: ['Text Editor', 'C#', 'Refactorings'],
        control: 'json', description: 'Off', nullable: false, userOnly: true, default: [], inspect: { defaultValue: [] },
    },
];

const state = (settings = SETTINGS, hasWorkspace = true): OptionsState => ({ settings, hasWorkspace });
const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

function setup() {
    const sent: OptionsRequest[] = [];
    render(<App api={{ postMessage: (request: OptionsRequest) => sent.push(request) }} />);
    send({ type: 'state', state: state() });
    return sent;
}
const last = (sent: OptionsRequest[]) => sent[sent.length - 1];

describe('Options App', () => {
    it('posts ready on mount', () => {
        const sent: OptionsRequest[] = [];
        render(<App api={{ postMessage: (request: OptionsRequest) => sent.push(request) }} />);
        expect(sent).toEqual([{ type: 'ready' }]);
    });

    it('shows the pages as a tree and the first page\'s settings', () => {
        setup();
        const tree = screen.getByRole('tree');
        expect(within(tree).getByText('Projects and Solutions')).toBeTruthy();
        expect(within(tree).getAllByText('General').length).toBe(1);
        expect(within(tree).getByText('Refactorings')).toBeTruthy();
        expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Projects and Solutions > General');
        expect(screen.getByLabelText('Preview Selected Items')).toBeTruthy();
        expect(screen.queryByLabelText('Maximum number of parallel project builds')).toBeNull();
    });

    it('changing a checkbox writes the setting to the user settings', () => {
        const sent = setup();
        fireEvent.click(screen.getByLabelText('Preview Selected Items'));
        expect(last(sent)).toEqual({ type: 'set', key: 'shinobi.solutionExplorer.previewSelectedItems', value: false, scope: 'user' });
    });

    it('the Workspace scope writes to the workspace, and is off without a folder', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('radio', { name: 'Workspace' }));
        fireEvent.click(screen.getByLabelText('Preview Selected Items'));
        expect(last(sent)).toMatchObject({ scope: 'workspace' });
        send({ type: 'state', state: state(SETTINGS, false) });
        expect((screen.getByRole('radio', { name: 'Workspace' }) as HTMLInputElement).disabled).toBe(true);
    });

    it('shows where a value comes from, and resets it', () => {
        const sent = setup();
        expect(screen.getByTestId('origin-shinobi.solutionExplorer.location').textContent).toBe('User');
        expect(screen.getByTestId('origin-shinobi.solutionExplorer.previewSelectedItems').textContent).toBe('Default');
        expect(screen.getByLabelText('Solution Explorer location').textContent).toContain('explorer');
        expect(screen.getByText('In the Explorer')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Reset Solution Explorer location' }));
        expect(last(sent)).toEqual({ type: 'reset', key: 'shinobi.solutionExplorer.location', scope: 'user' });
    });

    it('a dropdown pick writes the value', () => {
        const sent = setup();
        fireEvent.click(screen.getByLabelText('Solution Explorer location'));
        fireEvent.click(screen.getAllByRole('option').find(option => option.getAttribute('data-value') === 'sidebar')!);
        expect(last(sent)).toEqual({ type: 'set', key: 'shinobi.solutionExplorer.location', value: 'sidebar', scope: 'user' });
    });

    it('the box of an integer setting steps by whole numbers', () => {
        setup();
        fireEvent.click(screen.getByRole('treeitem', { name: 'Build and Run' }));
        expect(screen.getByLabelText('Maximum number of parallel project builds').getAttribute('step')).toBe('1');
    });

    it('a number is written on Enter, empty is no value', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('treeitem', { name: 'Build and Run' }));
        const input = screen.getByLabelText('Maximum number of parallel project builds');
        fireEvent.change(input, { target: { value: '4' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(last(sent)).toEqual({ type: 'set', key: 'shinobi.build.maxCpuCount', value: 4, scope: 'user' });
        send({ type: 'state', state: state(SETTINGS.map(setting => setting.key.endsWith('maxCpuCount') ? { ...setting, inspect: { defaultValue: null, globalValue: 4 } } : setting)) });
        expect((input as HTMLInputElement).value).toBe('4');
        fireEvent.change(input, { target: { value: '' } });
        fireEvent.blur(input);
        expect(last(sent)).toEqual({ type: 'set', key: 'shinobi.build.maxCpuCount', value: null, scope: 'user' });
    });

    it('text that is not a number is refused, not taken as empty: the setting stays and the box shows its value (#54)', () => {
        const sent = setup();
        send({ type: 'state', state: state(SETTINGS.map(setting => setting.key.endsWith('maxCpuCount') ? { ...setting, inspect: { defaultValue: null, globalValue: 4 } } : setting)) });
        fireEvent.click(screen.getByRole('treeitem', { name: 'Build and Run' }));
        const input = screen.getByLabelText('Maximum number of parallel project builds') as HTMLInputElement;
        const before = sent.length;
        // A number box with text that is no number reports the value '' and validity.badInput
        Object.defineProperty(input, 'validity', { configurable: true, get: () => ({ badInput: true }) });
        fireEvent.change(input, { target: { value: '' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(sent.length).toBe(before);
        expect(input.value).toBe('4');
    });

    it.each(['0', '-2', '2.5'])('a number the setting does not take (%s: minimum 1, whole numbers) is refused and the box shows the value again (#54)', typed => {
        const sent = setup();
        send({ type: 'state', state: state(SETTINGS.map(setting => setting.key.endsWith('maxCpuCount') ? { ...setting, inspect: { defaultValue: null, globalValue: 4 } } : setting)) });
        fireEvent.click(screen.getByRole('treeitem', { name: 'Build and Run' }));
        const input = screen.getByLabelText('Maximum number of parallel project builds') as HTMLInputElement;
        const before = sent.length;
        fireEvent.change(input, { target: { value: typed } });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(sent.length).toBe(before);
        expect(input.value).toBe('4');
    });

    it('arrays are edited in settings.json; a user-only setting cannot be set for the workspace', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('treeitem', { name: 'Refactorings' }));
        fireEvent.click(screen.getByRole('button', { name: 'Edit in settings.json' }));
        expect(last(sent)).toEqual({ type: 'openSettingsJson', scope: 'user' });
        fireEvent.click(screen.getByRole('radio', { name: 'Workspace' }));
        expect(screen.getByText('Only in the user settings')).toBeTruthy();
    });

    it('each setting links to VS Code\'s Settings', () => {
        const sent = setup();
        fireEvent.click(screen.getAllByRole('button', { name: 'Open in VS Code Settings' })[0]);
        expect(last(sent)).toEqual({ type: 'openSettings', key: 'shinobi.solutionExplorer.previewSelectedItems' });
    });

    it('a description is markdown shown as text: emphasis and code, never HTML', () => {
        setup();
        expect(document.querySelector('em')?.textContent).toBe('preview');
        expect([...document.querySelectorAll('code')].map(code => code.textContent)).toContain('shinobi.solutionExplorer.fileNesting');
        expect(document.querySelector('img')).toBeNull();
    });

    it('a change from VS Code\'s settings updates the tab', () => {
        setup();
        expect((screen.getByLabelText('Preview Selected Items') as HTMLInputElement).checked).toBe(true);
        send({ type: 'state', state: state(SETTINGS.map(setting => setting.key.endsWith('previewSelectedItems') ? { ...setting, inspect: { defaultValue: true, globalValue: false } } : setting)) });
        expect((screen.getByLabelText('Preview Selected Items') as HTMLInputElement).checked).toBe(false);
        expect(screen.getByTestId('origin-shinobi.solutionExplorer.previewSelectedItems').textContent).toBe('User');
    });

    it('notes when the workspace overrides the user value', () => {
        setup();
        send({ type: 'state', state: state(SETTINGS.map(setting => setting.key.endsWith('location') ? { ...setting, inspect: { defaultValue: 'sidebar', globalValue: 'explorer', workspaceValue: 'sidebar' } } : setting)) });
        expect(screen.getByText('The workspace settings override this value.')).toBeTruthy();
    });
});

describe('the contract with OptionsPanel', () => {
    requestContract(optionsRequests, {
        ready: { type: 'ready' },
        set: { type: 'set', key: 'shinobi.nuget.includePrerelease', value: true, scope: 'user' },
        reset: { type: 'reset', key: 'shinobi.nuget.includePrerelease', scope: 'workspace' },
        openSettings: { type: 'openSettings', key: 'shinobi.nuget.packageSources' },
        openSettingsJson: { type: 'openSettingsJson', scope: 'user' },
    });
    pageContract<OptionsMessage>({
        state: { type: 'state', state: state() },
        error: { type: 'error', message: 'The setting could not be written.' },
    }, () => { setup(); send({ type: 'state', state: state() }); });
});
