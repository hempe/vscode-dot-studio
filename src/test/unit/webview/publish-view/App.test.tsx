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
        { name: 'Ftp', target: 'FTP', settings, publishFolder: '/repo/Web/x' },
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
        setup(init({ selected: 'Ftp' }));

        expect(screen.getByRole('button', { name: 'Publish' })).toHaveProperty('disabled', true);
        expect(screen.getByText(/FTP/).textContent).toMatch(/not supported yet/);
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

    describe('Azure App Service profiles', () => {
        const SUB = 'sub-1';
        const ID = `/subscriptions/${SUB}/resourceGroups/shop-rg/providers/Microsoft.Web/sites/shop`;
        const azure = {
            resourceId: ID, subscriptionId: SUB, resourceGroup: 'shop-rg', appName: 'shop', linux: true, method: 'ZipDeploy',
            siteUrl: 'https://shop.azurewebsites.net', launchSite: true, scmHost: 'shop.scm.azurewebsites.net',
        };
        const azureProfile = (overrides: object = {}) => ({ name: 'shop - Zip Deploy', target: 'Azure', settings: { ...settings, publishDir: '' }, publishFolder: '/repo/Web', azure, ...overrides });
        const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
        const apps = [
            { id: ID, name: 'shop', subscriptionId: SUB, resourceGroup: 'shop-rg', linux: true, defaultHostName: 'shop.azurewebsites.net' },
            { id: ID.replace('shop-rg', 'old-rg').replace(/shop$/, 'legacy'), name: 'legacy', subscriptionId: SUB, resourceGroup: 'old-rg', linux: false, defaultHostName: 'legacy.azurewebsites.net' },
            { id: ID.replace(/shop$/, 'admin'), name: 'admin', subscriptionId: SUB, resourceGroup: 'shop-rg', linux: true, defaultHostName: 'admin.azurewebsites.net' },
        ];

        it('shows the app and publishes it; the end names the site with Open site', () => {
            const sent = setup(init({ profiles: [azureProfile()], selected: 'shop - Zip Deploy' }));
            expect(summary()).toEqual(expect.objectContaining({
                'Target': 'Azure App Service (Linux)', 'App': 'shop', 'Resource group': 'shop-rg', 'Subscription': SUB,
                'Site URL': 'https://shop.azurewebsites.net', 'Deploy with': 'Zip deploy', 'Configuration': 'Release',
            }));
            fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
            expect(last(sent)).toEqual({ type: 'publish', profile: 'shop - Zip Deploy' });
            send({ type: 'publishing', profile: 'shop - Zip Deploy', step: 'Deploying to shop...' });
            expect(screen.getByText('Deploying to shop...')).toBeTruthy();
            send({ type: 'published', profile: 'shop - Zip Deploy', succeeded: true, siteUrl: 'https://shop.azurewebsites.net' });
            expect(screen.getByText(/Published to https:\/\/shop\.azurewebsites\.net\./)).toBeTruthy();
            fireEvent.click(screen.getByText('Open site'));
            expect(last(sent)).toEqual({ type: 'openSite', profile: 'shop - Zip Deploy' });
        });

        it('a Web Deploy profile (Windows) says it is zip-deployed here; a failure shows its reason', () => {
            setup(init({ profiles: [azureProfile({ azure: { ...azure, linux: false, method: 'MSDeploy', slot: 'staging' } })], selected: 'shop - Zip Deploy' }));
            expect(summary()).toEqual(expect.objectContaining({ 'Target': 'Azure App Service (Windows)', 'App': 'shop (slot staging)', 'Deploy with': 'Zip deploy (the profile names Web Deploy, which Visual Studio uses)' }));
            send({ type: 'published', profile: 'shop - Zip Deploy', succeeded: false, reason: 'Azure refused it: no role.' });
            expect(screen.getByText(/Azure refused it: no role\./)).toBeTruthy();
        });

        it('edits the build settings of the profile (no folder, no file options)', () => {
            const sent = setup(init({ profiles: [azureProfile()], selected: 'shop - Zip Deploy' }));
            fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));
            expect(screen.queryByLabelText('Target location')).toBeNull();
            expect(screen.queryByLabelText('Produce single file')).toBeNull();
            choose('Configuration', 'Debug');
            fireEvent.click(screen.getByRole('button', { name: 'Save' }));
            expect(last(sent)).toEqual({ type: 'saveAzureSettings', profile: 'shop - Zip Deploy', settings: { configuration: 'Debug', targetFramework: 'net10.0', selfContained: false, runtimeIdentifier: undefined } });
        });

        it('a new profile: sign in, subscription, OS, resource group and app, then Finish', () => {
            const sent = setup(init());
            fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
            choose('Target', 'azure');
            expect(screen.getByRole('heading', { name: 'Publish to Azure App Service' })).toBeTruthy();
            expect(last(sent)).toEqual({ type: 'azureSignIn', interactive: false });
            send({ type: 'azureAccount', subscriptions: [] });
            fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
            expect(last(sent)).toEqual({ type: 'azureSignIn', interactive: true });
            send({ type: 'azureAccount', account: 'ana@contoso.com', source: 'vscode', subscriptions: [{ id: SUB, name: 'Production' }] });
            expect(screen.getByText(/Signed in as ana@contoso\.com/)).toBeTruthy();
            expect(last(sent)).toEqual({ type: 'azureApps', subscriptionId: SUB });
            expect(screen.getByRole('button', { name: 'Finish' })).toHaveProperty('disabled', true);
            send({ type: 'azureApps', subscriptionId: SUB, apps });
            // Linux first, like Visual Studio's list; the first group with an app of it, and its first app
            expect(screen.getByLabelText('Resource group').textContent).toBe('shop-rg');
            expect(screen.getByLabelText('App').textContent).toBe('admin');
            choose('App', 'shop');
            choose('Configuration', 'Debug');
            fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
            expect(last(sent)).toEqual({ type: 'createAzureProfile', app: apps[0], configuration: 'Debug' });

            choose('Operating system', 'windows');
            expect(screen.getByLabelText('Resource group').textContent).toBe('old-rg');
            expect(screen.getByLabelText('App').textContent).toBe('legacy');
        });

        it('says when the subscription has no app of that system, and Azure\'s errors', () => {
            setup(init());
            fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
            choose('Target', 'azure');
            send({ type: 'azureAccount', account: 'ana@contoso.com', source: 'azureCli', subscriptions: [{ id: SUB, name: 'Production' }] });
            expect(screen.getByText(/\(Azure CLI\)/)).toBeTruthy();
            send({ type: 'azureApps', subscriptionId: SUB, apps: [apps[1]] });
            expect(screen.getByText(/No App Service \(Linux\) app in this subscription/)).toBeTruthy();
            send({ type: 'azureApps', subscriptionId: SUB, apps: [], error: 'The access token is from the wrong issuer.' });
            expect(screen.getByText(/wrong issuer/)).toBeTruthy();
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

describe('profiles changed on disk (another editor, git)', () => {
    const changed = (data: PublishInit) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'changed', payload: data } })); });
    const withProfile = (overrides: object) => init({ selected: undefined, profiles: [
        { name: 'Ftp', target: 'FTP', settings, publishFolder: '/repo/Web/x' },
        { name: 'FolderProfile', target: 'Folder', publishFolder: '/repo/Web/bin/Release/net10.0/publish', settings: { ...settings, ...overrides } },
    ] });

    it('the summary and the profile list show the new values; the selected profile stays', () => {
        setup(init());
        changed(init({ selected: undefined, profiles: [
            { name: 'FolderProfile', target: 'Folder', settings: { ...settings, configuration: 'Debug' }, publishFolder: '/repo/Web/bin/Release/net10.0/publish' },
            { name: 'Ftp', target: 'FTP', settings, publishFolder: '/repo/Web/x' },
            { name: 'Nightly', target: 'Folder', settings, publishFolder: '/repo/Web/nightly' },
        ] }));
        expect(summary()['Configuration']).toBe('Debug');
        fireEvent.click(screen.getByLabelText('Publish profile'));
        expect(screen.getAllByRole('option').map(o => o.getAttribute('data-value'))).toEqual(['FolderProfile', 'Ftp', 'Nightly']);
    });

    it('open settings keep what the user changed; the fields they did not touch take the values from disk', () => {
        const sent = setup(init());
        fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));
        choose('Target framework', 'net8.0');

        changed(withProfile({ configuration: 'Debug', targetFramework: 'net10.0', deleteExistingFiles: true }));

        // Still editing: the form did not close
        expect(screen.getByLabelText('Target framework')).toHaveProperty('value', 'net8.0');
        expect(screen.getByLabelText('Configuration')).toHaveProperty('value', 'Debug');
        expect(screen.getByLabelText('Delete all existing files prior to publish')).toHaveProperty('checked', true);
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(last(sent)).toEqual({
            type: 'saveSettings',
            profile: 'FolderProfile',
            settings: { ...settings, configuration: 'Debug', targetFramework: 'net8.0', deleteExistingFiles: true },
        });
    });

    it('open container settings keep what the user typed', () => {
        const container = { registry: 'localhost:5000', tag: 'latest', runtimeIdentifier: 'linux-x64', configuration: 'Release' };
        const profile = (overrides: object) => ({ name: 'localhost_5000', target: 'Container', settings, publishFolder: '/repo/Web', container: { ...container, ...overrides } });
        const sent = setup(init({ profiles: [profile({})], selected: 'localhost_5000' }));
        fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));
        fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '2.0' } });

        changed(init({ profiles: [profile({ registry: 'ghcr.io', tag: '1.5' })], selected: undefined }));

        expect(screen.getByLabelText('Tag')).toHaveProperty('value', '2.0');
        expect(screen.getByLabelText('Registry')).toHaveProperty('value', 'ghcr.io');
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect((last(sent) as any).settings).toEqual({ ...container, registry: 'ghcr.io', tag: '2.0' });
    });

    it('the selected profile deleted on disk: the tab shows the first one left (the settings it edited are gone)', () => {
        setup(init());
        fireEvent.click(screen.getByRole('button', { name: 'Show all settings' }));
        changed(init({ selected: undefined, profiles: [{ name: 'Ftp', target: 'FTP', settings, publishFolder: '/repo/Web/x' }] }));
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
        expect(screen.getByLabelText('Publish profile').textContent).toContain('Ftp');
    });

    it('a new profile being made stays open', () => {
        setup(init());
        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        const before = document.body.innerHTML;
        changed(withProfile({ configuration: 'Debug' }));
        expect(screen.queryByRole('button', { name: 'Show all settings' })).toBeNull();
        expect(document.body.innerHTML).toBe(before);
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
        azureSignIn: { type: 'azureSignIn', interactive: true },
        azureApps: { type: 'azureApps', subscriptionId: 'sub-1' },
        createAzureProfile: { type: 'createAzureProfile', app: { id: '/subscriptions/sub-1/resourceGroups/rg/providers/Microsoft.Web/sites/shop', name: 'shop', subscriptionId: 'sub-1', resourceGroup: 'rg', linux: true, defaultHostName: 'shop.azurewebsites.net' }, configuration: 'Release' },
        saveAzureSettings: { type: 'saveAzureSettings', profile: 'shop - Zip Deploy', settings: { configuration: 'Release', selfContained: false } },
        openSite: { type: 'openSite', profile: 'shop - Zip Deploy' },
    });
    pageContract<PublishMessage>({
        init: { type: 'init', payload: init() },
        changed: { type: 'changed', payload: init() },
        publishing: { type: 'publishing', profile: init().profiles[0]?.name ?? 'FolderProfile' },
        published: { type: 'published', profile: init().profiles[0]?.name ?? 'FolderProfile', succeeded: true },
        folderPicked: { type: 'folderPicked', path: '/repo/out' },
        error: { type: 'error', message: 'The profile could not be written.' },
        azureAccount: { type: 'azureAccount', account: 'alex@contoso.com', source: 'vscode', subscriptions: [{ id: 'sub-1', name: 'Contoso' }] },
        azureApps: { type: 'azureApps', subscriptionId: 'sub-1', apps: [] },
    }, () => { setup(init()); });
});
