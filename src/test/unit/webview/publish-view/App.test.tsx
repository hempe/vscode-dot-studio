import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/publish-view/App';
import { PublishInit, PublishRequest } from '../../../../types/publish';
import { publishRequests, PublishMessage } from '../../../../types/publish';
import { pageContract, requestContract } from '../../helpers/contractTest';

const settings = {
    configuration: 'Release', targetFramework: 'net10.0', publishDir: 'bin/Release/net10.0/publish/',
    selfContained: false, runtimeIdentifier: undefined, singleFile: false, readyToRun: false, trimmed: false, deleteExistingFiles: false,
};
const init = (overrides: Partial<PublishInit> = {}): PublishInit => ({
    projectName: 'Shop.Web',
    profiles: [
        { name: 'Azure', target: 'ZipDeploy', settings, publishFolder: '/repo/Web/x' },
        { name: 'FolderProfile', target: 'Folder', settings, publishFolder: '/repo/Web/bin/Release/net10.0/publish' },
    ],
    selected: 'FolderProfile',
    configurations: ['Debug', 'Release'],
    frameworks: ['net8.0', 'net10.0'],
    runtimes: ['win-x64', 'linux-x64'],
    hostRuntime: 'linux-x64',
    newProfile: settings,
    containerRuntimes: ['linux-x64', 'linux-arm64', 'linux-musl-x64', 'linux-musl-arm64'],
    newContainer: { registry: '', tag: 'latest', runtimeIdentifier: 'linux-x64', configuration: 'Release' },
    defaultRepository: 'shop-web',
    ...overrides,
});

/** Picks a value in one of the Select dropdowns */
function choose(label: string, value: string) {
    fireEvent.click(screen.getByLabelText(label));
    fireEvent.click(screen.getAllByRole('option').find(o => o.getAttribute('data-value') === value)!);
}

function setup(data: PublishInit) {
    const sent: PublishRequest[] = [];
    render(<App api={{ postMessage: (request: PublishRequest) => sent.push(request) }} />);
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'init', payload: data } })); });
    return sent;
}

const last = <T,>(items: T[]) => items[items.length - 1];

const summary = () => Object.fromEntries([...document.querySelectorAll('.summary dt')].map(dt => [dt.textContent, dt.nextElementSibling!.textContent]));

describe('Publish tab', () => {
    it('shows the profile like Visual Studio\'s publish page and publishes it', () => {
        const sent = setup(init());

        expect(sent).toEqual([{ type: 'ready' }]);
        expect(summary()).toEqual(expect.objectContaining({
            'Target': 'Folder',
            'Target location': '/repo/Web/bin/Release/net10.0/publish',
            'Configuration': 'Release',
            'Target framework': 'net10.0',
            'Deployment mode': 'Framework-dependent',
            'Target runtime': 'Portable',
        }));

        fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
        expect(last(sent)).toEqual({ type: 'publish', profile: 'FolderProfile' });

        act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'publishing', profile: 'FolderProfile' } })); });
        expect(screen.getByRole('button', { name: 'Publishing...' })).toHaveProperty('disabled', true);
        act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'published', profile: 'FolderProfile', succeeded: false } })); });
        expect(screen.getByText(/Publish failed/)).toBeTruthy();
    });

    it('explains profiles of other targets instead of publishing them', () => {
        setup(init({ selected: 'Azure' }));

        expect(screen.getByRole('button', { name: 'Publish' })).toHaveProperty('disabled', true);
        expect(screen.getByText(/ZipDeploy/).textContent).toMatch(/not supported yet/);
    });

    describe('container registry profiles', () => {
        const container = { registry: 'localhost:5000', tag: 'latest', runtimeIdentifier: 'linux-x64', configuration: 'Release' };
        const containerProfile = (overrides: object = {}) => ({
            name: 'localhost_5000', target: 'Container', settings, publishFolder: '/repo/Web', container, image: 'localhost:5000/shop-web:latest', ...overrides,
        });
        const withContainer = (overrides: object = {}) => init({ profiles: [containerProfile(overrides)], selected: 'localhost_5000' });

        it('shows the registry, image and runtime, and publishes', () => {
            const sent = setup(withContainer());

            expect(summary()).toEqual({
                'Target': 'Container registry',
                'Registry': 'localhost:5000',
                'Image': 'localhost:5000/shop-web:latest',
                'Base image': 'Default (inferred from the project)',
                'Target runtime': 'linux-x64',
                'Configuration': 'Release',
            });
            fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
            expect(last(sent)).toEqual({ type: 'publish', profile: 'localhost_5000' });
            act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'published', profile: 'localhost_5000', succeeded: true } })); });
            expect(screen.getByText(/Pushed localhost:5000\/shop-web:latest\./)).toBeTruthy();
            fireEvent.click(screen.getByText('Copy image name'));
            expect(last(sent)).toEqual({ type: 'copyImageName', profile: 'localhost_5000' });
        });

        it('the result of a publish is for the settings it ran with: changed settings drop it', () => {
            setup(withContainer({ container: { ...container, registry: '', archiveOutputPath: 'bin/container/' }, archiveFile: '/repo/Web/bin/container/shop-web.tar.gz', image: 'shop-web:latest' }));
            act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'published', profile: 'localhost_5000', succeeded: true } })); });
            expect(screen.getByText(/Saved \/repo\/Web\/bin\/container\/shop-web\.tar\.gz/)).toBeTruthy();
            // Saved with a registry instead of the file: the tab gets the new settings; nothing was pushed
            act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'init', payload: withContainer() } })); });
            expect(screen.queryByText(/Pushed/)).toBeNull();
            expect(screen.getByText('Ready to publish.')).toBeTruthy();
        });

        it('a failed push says how to sign in (docker, podman, and az acr for Azure)', () => {
            setup(withContainer({ container: { ...container, registry: 'shopacr.azurecr.io' } }));
            act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'published', profile: 'localhost_5000', succeeded: false } })); });
            const text = document.querySelector('.status.failed')!.textContent;
            expect(text).toMatch(/docker login shopacr\.azurecr\.io or podman login shopacr\.azurecr\.io/);
            expect(text).toMatch(/az acr login -n shopacr/);
        });

        it('the local Docker or Podman and the .tar.gz file', () => {
            setup(init({
                profiles: [
                    containerProfile({ name: 'ContainerProfile', container: { ...container, registry: '' }, image: 'shop-web:latest' }),
                    containerProfile({ name: 'ContainerProfile1', container: { ...container, archiveOutputPath: 'bin/container/' }, archiveFile: '/repo/Web/bin/container/shop-web.tar.gz' }),
                ],
                selected: 'ContainerProfile',
            }));
            expect(summary()).toMatchObject({ 'Target': 'Local Docker or Podman', 'Registry': 'Local Docker or Podman' });
            act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'published', profile: 'ContainerProfile', succeeded: true } })); });
            expect(screen.getByText(/Loaded shop-web:latest into the local Docker or Podman\./)).toBeTruthy();

            choose('Publish profile', 'ContainerProfile1');
            expect(summary()).toMatchObject({ 'Target': 'Container image file (.tar.gz)', 'Image file': '/repo/Web/bin/container/shop-web.tar.gz' });
            expect(summary()).not.toHaveProperty('Registry');
        });

        it('refuses a Dockerfile profile with its own text', () => {
            setup(init({ profiles: [{ name: 'Hub', target: 'Dockerfile', settings, publishFolder: '/x' }], selected: 'Hub' }));
            expect(screen.getByRole('button', { name: 'Publish' })).toHaveProperty('disabled', true);
            expect(screen.getByText(/from a Dockerfile/).textContent).toMatch(/docker build or podman build/);
            expect(screen.queryByRole('button', { name: 'Show all settings' })).toBeNull();
        });

        it('edits the settings; the image name stays empty for the default', () => {
            const sent = setup(withContainer());
            fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));

            expect(screen.getByLabelText('Image name').getAttribute('placeholder')).toBe('shop-web');
            fireEvent.change(screen.getByLabelText('Registry'), { target: { value: 'registry.example.com' } });
            fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '1.0;latest' } });
            fireEvent.change(screen.getByLabelText('Base image'), { target: { value: 'mcr.microsoft.com/dotnet/aspnet:10.0-alpine' } });
            choose('Target runtime', 'linux-musl-x64');
            choose('Configuration', 'Debug');
            fireEvent.click(screen.getByRole('button', { name: 'Save' }));

            expect(last(sent)).toEqual({
                type: 'saveContainerSettings',
                profile: 'localhost_5000',
                settings: { registry: 'registry.example.com', tag: '1.0;latest', baseImage: 'mcr.microsoft.com/dotnet/aspnet:10.0-alpine', runtimeIdentifier: 'linux-musl-x64', configuration: 'Debug' },
            });
        });

        it('checks registry, image name and tag before saving', () => {
            setup(withContainer());
            fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));
            const save = () => screen.getByRole('button', { name: 'Save' });

            fireEvent.change(screen.getByLabelText('Registry'), { target: { value: 'https://registry.example.com/' } });
            expect(screen.getByRole('alert').textContent).toMatch(/without https:\/\//);
            expect(save()).toHaveProperty('disabled', true);
            fireEvent.change(screen.getByLabelText('Registry'), { target: { value: 'registry.example.com:5000' } });
            expect(save()).toHaveProperty('disabled', false);

            fireEvent.change(screen.getByLabelText('Image name'), { target: { value: 'Shop.Web' } });
            expect(screen.getByRole('alert').textContent).toMatch(/Lowercase/);
            fireEvent.change(screen.getByLabelText('Image name'), { target: { value: 'team/shop-web' } });
            expect(screen.queryByRole('alert')).toBeNull();

            fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '' } });
            expect(save()).toHaveProperty('disabled', true);
            fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '-v1' } });
            expect(screen.getByRole('alert').textContent).toMatch(/128 characters/);
            fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'v1.2_rc-1' } });
            expect(save()).toHaveProperty('disabled', false);
        });

        it('creates a new profile for a registry, or one that saves a .tar.gz file', () => {
            const sent = setup(init());
            fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
            choose('Target', 'container');
            expect(screen.getByRole('heading', { name: 'Publish to a container registry' })).toBeTruthy();
            fireEvent.click(screen.getByLabelText('Save as a .tar.gz file instead (no Docker or registry needed)'));
            expect(screen.getByLabelText('Registry')).toHaveProperty('disabled', true);
            expect(screen.getByLabelText('File or folder')).toHaveProperty('value', 'bin/container/');
            fireEvent.click(screen.getByRole('button', { name: 'Finish' }));

            expect(last(sent)).toEqual({
                type: 'createContainerProfile',
                settings: { registry: '', tag: 'latest', runtimeIdentifier: 'linux-x64', configuration: 'Release', archiveOutputPath: 'bin/container/' },
            });
        });
    });

    it('starts with a new Folder profile when the project has none', () => {
        const sent = setup(init({ profiles: [], selected: undefined }));

        expect(screen.getByRole('heading', { name: 'Publish to a folder' })).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Folder location'), { target: { value: '/srv/www/shop/' } });
        fireEvent.click(screen.getByRole('button', { name: 'Finish' }));

        expect(last(sent)).toEqual({ type: 'createProfile', publishDir: '/srv/www/shop/' });
    });

    it('edits all settings; self-contained picks this machine\'s runtime, and single file needs a runtime', () => {
        const sent = setup(init());
        fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));

        expect(screen.getByLabelText('Produce single file')).toHaveProperty('disabled', true);
        choose('Deployment mode', 'self-contained');
        expect(screen.getByLabelText('Target runtime')).toHaveProperty('value', 'linux-x64');
        fireEvent.click(screen.getByLabelText('Produce single file'));
        choose('Target framework', 'net8.0');
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        expect(last(sent)).toEqual({
            type: 'saveSettings',
            profile: 'FolderProfile',
            settings: { ...settings, targetFramework: 'net8.0', selfContained: true, runtimeIdentifier: 'linux-x64', singleFile: true },
        });
    });

    it('drops the options that need a runtime when going back to Portable', () => {
        const sent = setup(init({
            profiles: [{ name: 'FolderProfile', target: 'Folder', publishFolder: '/x', settings: { ...settings, selfContained: true, runtimeIdentifier: 'linux-x64', singleFile: true, readyToRun: true, trimmed: true } }],
        }));
        fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));
        choose('Target runtime', '');
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        expect((last(sent) as any).settings).toEqual({ ...settings, selfContained: false, runtimeIdentifier: undefined, singleFile: false, readyToRun: false, trimmed: false });
    });
});

describe('the contract with PublishPanel', () => {
    requestContract(publishRequests, {
        ready: { type: 'ready' },
        publish: { type: 'publish', profile: 'FolderProfile' },
        createProfile: { type: 'createProfile', publishDir: 'bin/publish' },
        createContainerProfile: { type: 'createContainerProfile', settings: { registry: '', tag: 'latest' } as never },
        saveSettings: { type: 'saveSettings', profile: 'FolderProfile', settings: settings as never },
        saveContainerSettings: { type: 'saveContainerSettings', profile: 'Container', settings: { registry: 'ghcr.io', tag: '1.0' } as never },
        renameProfile: { type: 'renameProfile', profile: 'FolderProfile' },
        deleteProfile: { type: 'deleteProfile', profile: 'FolderProfile' },
        openProfile: { type: 'openProfile', profile: 'FolderProfile' },
        openFolder: { type: 'openFolder', profile: 'FolderProfile' },
        copyImageName: { type: 'copyImageName', profile: 'Container' },
        browseFolder: { type: 'browseFolder', current: 'bin/publish' },
    });
    pageContract<PublishMessage>({
        init: { type: 'init', payload: init() },
        publishing: { type: 'publishing', profile: init().profiles[0]?.name ?? 'FolderProfile' },
        published: { type: 'published', profile: init().profiles[0]?.name ?? 'FolderProfile', succeeded: true },
        folderPicked: { type: 'folderPicked', path: '/repo/out' },
        error: { type: 'error', message: 'The profile could not be written.' },
    }, () => { setup(init()); });
});
