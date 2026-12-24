import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/configuration-view/App';
import { ConfigurationManagerRequest, ConfigurationManagerState } from '../../../../types/configurationManager';
import { configurationManagerRequests, ConfigurationManagerMessage } from '../../../../types/configurationManager';
import { pageContract, requestContract } from '../../helpers/contractTest';

const state = (platforms = ['Any CPU', 'x64']): ConfigurationManagerState => ({
    configurations: ['Debug', 'Release'], platforms, activeConfiguration: 'Debug', activePlatform: 'Any CPU',
    projects: [{ path: '/repo/Web/Web.csproj', name: 'Web', configurations: ['Debug', 'Release'], platforms }],
    mappings: {},
});

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

function setup() {
    const sent: ConfigurationManagerRequest[] = [];
    render(<App api={{ postMessage: (r: ConfigurationManagerRequest) => sent.push(r) }} />);
    return sent;
}

describe('Configuration Manager App', () => {
    it('posts ready on mount', () => {
        expect(setup()).toEqual([{ type: 'ready' }]);
    });

    it('renders a state message', () => {
        setup();
        send({ type: 'state', state: state() });
        expect(screen.getByLabelText('Active solution configuration').textContent).toContain('Debug');
        expect(screen.getByLabelText('Active solution platform').textContent).toContain('Any CPU');
        expect(screen.getByText('Web')).toBeTruthy();
    });

    it('posts setActive with both values', () => {
        const sent = setup();
        send({ type: 'state', state: state() });
        fireEvent.click(screen.getByLabelText('Active solution configuration'));
        fireEvent.click(screen.getAllByRole('option').find(o => o.getAttribute('data-value') === 'Release')!);
        expect(sent[sent.length - 1]).toEqual({ type: 'setActive', configuration: 'Release', platform: 'Any CPU' });
    });

    it('shows an error banner, dismissable, and clears it on the next request', () => {
        const sent = setup();
        send({ type: 'state', state: state() });
        send({ type: 'error', message: 'Cannot remove' });
        expect(screen.getByRole('alert').textContent).toContain('Cannot remove');
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(screen.queryByRole('alert')).toBeNull();
        send({ type: 'error', message: 'Again' });
        fireEvent.click(screen.getByLabelText('Active solution configuration'));
        fireEvent.click(screen.getAllByRole('option').find(o => o.getAttribute('data-value') === 'Release')!);
        expect(sent[sent.length - 1].type).toBe('setActive');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    // A project file evaluated again (the solution fires) sends the grid right after a refusal: the refusal stayed for a
    // moment only and the taken-name check saw no message (check-configuration-grid, 2 of 8 runs, 2026-12-24). As Visual
    // Studio's message box, it stays until Dismiss or the next change.
    it('keeps the error banner when a state comes after it', () => {
        setup();
        send({ type: 'state', state: state() });
        send({ type: 'error', message: 'The configuration "release" already exists' });
        send({ type: 'state', state: state() });
        expect(screen.getByRole('alert').textContent).toContain('already exists');
    });

    it('hides the platform select with a single platform', () => {
        setup();
        send({ type: 'state', state: state(['Any CPU']) });
        expect(screen.queryByLabelText('Active solution platform')).toBeNull();
    });

    it('toggles the editors', () => {
        setup();
        send({ type: 'state', state: state() });
        fireEvent.click(screen.getByRole('button', { name: 'Edit Configurations...' }));
        expect(screen.getByLabelText('New configuration name')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Edit Platforms...' }));
        expect(screen.getByLabelText('New platform name')).toBeTruthy();
    });
});

describe('the contract with ConfigurationManagerPanel', () => {
    requestContract(configurationManagerRequests, {
        ready: { type: 'ready' },
        setActive: { type: 'setActive', configuration: 'Release', platform: 'x64' },
        setMapping: { type: 'setMapping', project: '/repo/Web/Web.csproj', configuration: 'Debug', platform: 'Any CPU', mapping: { configuration: 'Release', platform: 'x64', build: true } },
        addConfiguration: { type: 'addConfiguration', name: 'Staging', copyFrom: 'Release' },
        renameConfiguration: { type: 'renameConfiguration', from: 'Staging', to: 'Test' },
        removeConfiguration: { type: 'removeConfiguration', name: 'Test' },
        addPlatform: { type: 'addPlatform', name: 'ARM64' },
        renamePlatform: { type: 'renamePlatform', from: 'ARM64', to: 'arm64' },
        removePlatform: { type: 'removePlatform', name: 'arm64' },
        addProjectConfiguration: { type: 'addProjectConfiguration', project: 'Web/Web.csproj', name: 'Staging', copyFrom: 'Release', createSolutionConfigurations: true, configuration: 'Debug', platform: 'Any CPU' },
        addProjectPlatform: { type: 'addProjectPlatform', project: 'Web/Web.csproj', name: 'x64', createSolutionPlatforms: false, configuration: 'Debug', platform: 'Any CPU' },
        renameProjectConfiguration: { type: 'renameProjectConfiguration', project: 'Web/Web.csproj', from: 'Staging', to: 'Test' },
        renameProjectPlatform: { type: 'renameProjectPlatform', project: 'Web/Web.csproj', from: 'x64', to: 'ARM64' },
        removeProjectConfiguration: { type: 'removeProjectConfiguration', project: 'Web/Web.csproj', name: 'Test' },
        removeProjectPlatform: { type: 'removeProjectPlatform', project: 'Web/Web.csproj', name: 'ARM64' },
    });
    pageContract<ConfigurationManagerMessage>({
        state: { type: 'state', state: state() },
        error: { type: 'error', message: 'The solution file could not be written.' },
    }, () => { setup(); send({ type: 'state', state: state() }); });
});
