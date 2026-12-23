import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../../../webview/properties-view/App';
import { resetTranslations } from '../../../../webview/shared/i18n';
import { LaunchProfileEntry, ProjectPropertiesRequest, ProjectPropertiesState } from '../../../../types/projectProperties';

const web: LaunchProfileEntry = {
    name: 'https', runnable: true,
    fields: { commandName: 'Project', commandLineArgs: '--verbose', applicationUrl: 'https://localhost:7001', launchBrowser: true, dotnetRunMessages: true, environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } },
};
const iis: LaunchProfileEntry = {
    name: 'IIS Express', runnable: false,
    fields: { commandName: 'IISExpress', launchBrowser: true, dotnetRunMessages: false, environmentVariables: {} },
};
const state = (overrides: Partial<ProjectPropertiesState> = {}): ProjectPropertiesState => ({
    projectName: 'App', projectPath: '/repo/App/App.csproj', launchSettingsPath: 'C:\\repo\\App\\Properties\\launchSettings.json', configuration: 'Debug', frameworks: ['net8.0'], framework: 'net8.0', evaluation: 'done',
    properties: [], profiles: [web, iis], buildEvents: { pre: { command: '', form: 'none' }, post: { command: '', form: 'none' } }, ...overrides,
});
const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
function setup(initial = state()) {
    const sent: ProjectPropertiesRequest[] = [];
    render(<App api={{ postMessage: (request: ProjectPropertiesRequest) => sent.push(request) }} />);
    send({ type: 'state', state: initial });
    fireEvent.click(screen.getByRole('tab', { name: 'Debug' }));
    return sent;
}
const profileList = () => within(screen.getByRole('listbox', { name: 'Launch profiles' }));
const select = (name: string) => fireEvent.click(profileList().getByRole('option', { name: new RegExp(`^${name}`) }));
const nameField = () => screen.getByLabelText('Profile name') as HTMLInputElement;
const type = (field: HTMLElement, value: string, key?: string) => {
    fireEvent.change(field, { target: { value } });
    if (key) {
        fireEvent.keyDown(field, { key });
    }
};
const selectedName = () => profileList().getAllByRole('option').find(option => option.getAttribute('aria-selected') === 'true')?.querySelector('.pp-profile-name')?.textContent;
const requests = (sent: ProjectPropertiesRequest[], kind: ProjectPropertiesRequest['type']) => sent.filter(request => request.type === kind);

describe('Debug page (launch profiles)', () => {
    it('lists the profiles and shows the first one', () => {
        setup();
        expect(profileList().getAllByRole('option').map(option => option.textContent)).toEqual([
            expect.stringContaining('https'), expect.stringContaining('IIS Express'),
        ]);
        expect((screen.getByLabelText('Command line arguments') as HTMLInputElement).value).toBe('--verbose');
        expect((screen.getByLabelText('App URL') as HTMLInputElement).value).toBe('https://localhost:7001');
    });

    it('says when the project has no profiles', () => {
        setup(state({ profiles: [] }));
        expect(screen.getByText(/This project has no launch profiles/)).toBeTruthy();
    });

    it('shows why launchSettings.json cannot be read', () => {
        setup(state({ profiles: [], profilesError: 'launchSettings.json cannot be read: a syntax error at line {0}.', profilesErrorArgs: ['3'] }));
        expect(screen.getByText('launchSettings.json cannot be read: a syntax error at line 3.')).toBeTruthy();
    });

    it('shows why launchSettings.json cannot be read in the language of VS Code', () => {
        document.head.innerHTML = `<script id="shinobi-l10n" type="application/json">${JSON.stringify({
            'launchSettings.json cannot be read: the profile {0} is not an object.': '无法读取 launchSettings.json: 配置文件 {0} 不是对象。',
        })}</script>`;
        resetTranslations();
        try {
            setup(state({ profiles: [], profilesError: 'launchSettings.json cannot be read: the profile {0} is not an object.', profilesErrorArgs: ['web'] }));
            expect(screen.getByText('无法读取 launchSettings.json: 配置文件 web 不是对象。')).toBeTruthy();
        } finally {
            document.head.innerHTML = '';
            resetTranslations();
        }
    });

    it('marks a profile F5 cannot start', () => {
        setup();
        expect(profileList().getByRole('option', { name: /IIS Express/ }).textContent).toContain('F5 cannot start this profile');
        expect(profileList().getByRole('option', { name: /https/ }).textContent).not.toContain('F5 cannot start this profile');
    });

    it('Add asks for the name in the page: Enter sends it, Escape cancels', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        type(nameField(), 'Profile 2', 'Enter');
        expect(sent).toContainEqual({ type: 'addProfile', name: 'Profile 2' });
        expect(screen.queryByLabelText('Profile name')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        type(nameField(), 'Other', 'Escape');
        expect(screen.queryByLabelText('Profile name')).toBeNull();
        expect(requests(sent, 'addProfile')).toHaveLength(1);
    });

    it('refuses an empty or clashing name in the page before sending', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        type(nameField(), '  ', 'Enter');
        expect(screen.getByText('Enter a profile name.')).toBeTruthy();
        type(nameField(), 'HTTPS', 'Enter');
        expect(screen.getByText('A profile named HTTPS already exists.')).toBeTruthy();
        expect(requests(sent, 'addProfile')).toEqual([]);
    });

    it('Rename turns the name into a field in the list', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
        expect(nameField().value).toBe('https');
        type(nameField(), 'IIS express', 'Enter');
        expect(screen.getByText('A profile named IIS express already exists.')).toBeTruthy();
        type(nameField(), 'secure', 'Enter');
        expect(sent).toContainEqual({ type: 'renameProfile', name: 'https', newName: 'secure' });
    });

    it('Duplicate proposes "<name> (copy)"', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
        expect(nameField().value).toBe('https (copy)');
        fireEvent.keyDown(nameField(), { key: 'Enter' });
        expect(sent).toContainEqual({ type: 'duplicateProfile', name: 'https', newName: 'https (copy)' });
    });

    it('Delete asks in the page and only then sends', () => {
        const sent = setup();
        select('IIS Express');
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(screen.getByText('Delete profile IIS Express?')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByText('Delete profile IIS Express?')).toBeNull();
        expect(requests(sent, 'deleteProfile')).toEqual([]);
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(sent).toContainEqual({ type: 'deleteProfile', name: 'IIS Express' });
    });

    it('shows a refused profile request next to that profile', () => {
        setup();
        send({ type: 'writeResult', tag: 'profile:https', ok: false, message: 'launchSettings.json cannot be read: {0}', messageArgs: ['bad JSON'] });
        expect(profileList().getByText('launchSettings.json cannot be read: bad JSON')).toBeTruthy();
    });

    it('shows a refused new profile above the list', () => {
        setup();
        send({ type: 'writeResult', tag: 'profile:New', ok: false, message: 'A profile named {0} already exists.', messageArgs: ['New'] });
        expect(screen.getByRole('alert').textContent).toContain('A profile named New already exists.');
    });

    it('sends the fields with only the edited one changed, after blur', () => {
        const sent = setup();
        const args = screen.getByLabelText('Command line arguments');
        type(args, '--quiet');
        expect(requests(sent, 'setProfileFields')).toEqual([]);
        fireEvent.blur(args);
        expect(sent).toContainEqual({ type: 'setProfileFields', name: 'https', fields: { ...web.fields, commandLineArgs: '--quiet' } });
    });

    it('an emptied text field leaves the profile', () => {
        const sent = setup();
        const args = screen.getByLabelText('Command line arguments');
        type(args, '');
        fireEvent.blur(args);
        const { commandLineArgs: _dropped, ...rest } = web.fields;
        expect(requests(sent, 'setProfileFields').pop()).toEqual({ type: 'setProfileFields', name: 'https', fields: rest });
        expect('commandLineArgs' in (requests(sent, 'setProfileFields').pop() as { fields: object }).fields).toBe(false);
    });

    it('writes a checkbox at once', () => {
        const sent = setup();
        fireEvent.click(screen.getByLabelText('Launch browser'));
        expect(sent).toContainEqual({ type: 'setProfileFields', name: 'https', fields: { ...web.fields, launchBrowser: false } });
    });

    it('edits environment variables as KEY=value lines, empty lines dropped', () => {
        const sent = setup();
        const env = screen.getByLabelText('Environment variables') as HTMLTextAreaElement;
        expect(env.value).toBe('ASPNETCORE_ENVIRONMENT=Development');
        type(env, 'ASPNETCORE_ENVIRONMENT=Staging\n\nFEATURE = on\n');
        fireEvent.blur(env);
        expect(sent).toContainEqual({ type: 'setProfileFields', name: 'https', fields: { ...web.fields, environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Staging', FEATURE: 'on' } } });
    });

    it('a value written and put back before the state comes is written back (#104)', () => {
        const sent = setup();
        const args = screen.getByLabelText('Command line arguments');
        fireEvent.focus(args);
        type(args, '--quiet', 'Enter');
        type(args, '--verbose', 'Enter');
        const env = screen.getByLabelText('Environment variables');
        fireEvent.focus(env);
        type(env, 'A=1');
        fireEvent.blur(env);
        fireEvent.focus(env);
        type(env, 'ASPNETCORE_ENVIRONMENT=Development');
        fireEvent.blur(env);
        expect(requests(sent, 'setProfileFields').pop()).toEqual({ type: 'setProfileFields', name: 'https', fields: web.fields });
    });

    it('two quick edits before the state comes back are both sent', () => {
        const sent = setup();
        fireEvent.click(screen.getByLabelText('Launch browser'));
        fireEvent.click(screen.getByLabelText('Show dotnet run messages'));
        expect(requests(sent, 'setProfileFields').pop()).toEqual({ type: 'setProfileFields', name: 'https', fields: { ...web.fields, launchBrowser: false, dotnetRunMessages: false } });
        // The state of the profile replaces the pending copy
        send({ type: 'state', state: state() });
        expect((screen.getByLabelText('Launch browser') as HTMLInputElement).checked).toBe(true);
    });

    it('the selection survives a state update', () => {
        setup();
        select('IIS Express');
        send({ type: 'state', state: state({ profiles: [{ ...web }, { ...iis }] }) });
        expect(selectedName()).toBe('IIS Express');
    });

    it('the selection follows a successful rename', () => {
        setup();
        select('IIS Express');
        fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
        type(nameField(), 'IIS', 'Enter');
        expect(selectedName()).toBe('IIS Express');
        send({ type: 'state', state: state({ profiles: [web, { ...iis, name: 'IIS' }] }) });
        expect(selectedName()).toBe('IIS');
    });

    it('the selection stays after a refused rename', () => {
        setup();
        select('IIS Express');
        fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
        type(nameField(), 'IIS', 'Enter');
        send({ type: 'writeResult', tag: 'profile:IIS Express', ok: false, message: 'launchSettings.json changed while saving. Try again.' });
        send({ type: 'state', state: state() });
        expect(selectedName()).toBe('IIS Express');
        expect(profileList().getByText('launchSettings.json changed while saving. Try again.')).toBeTruthy();
    });

    it('sends the same profile field again after the write was refused', () => {
        const sent = setup();
        const args = screen.getByLabelText('Command line arguments');
        fireEvent.focus(args);
        type(args, '--other', 'Enter');
        send({ type: 'writeResult', tag: 'profile:https', ok: false, message: 'launchSettings.json changed while saving. Try again.' });
        fireEvent.keyDown(args, { key: 'Enter' });
        expect(requests(sent, 'setProfileFields')).toHaveLength(2);
    });

    it('a new profile is selected once it exists', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        type(nameField(), 'Third', 'Enter');
        send({ type: 'state', state: state({ profiles: [web, iis, { ...web, name: 'Third' }] }) });
        expect(selectedName()).toBe('Third');
    });

    it('environment values keep their = and lose the surrounding spaces; a line without = is an empty value', () => {
        const sent = setup();
        const env = screen.getByLabelText('Environment variables');
        type(env, 'KEY=a=b\n  SPACED  =  v  \nFOO\n=nokey');
        fireEvent.blur(env);
        expect(sent).toContainEqual({ type: 'setProfileFields', name: 'https', fields: { ...web.fields, environmentVariables: { KEY: 'a=b', SPACED: 'v', FOO: '' } } });
    });

    it('the name field is outside the list and marks a refused name', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        expect(screen.getByRole('listbox', { name: 'Launch profiles' }).contains(nameField())).toBe(false);
        expect(nameField().getAttribute('aria-invalid')).toBe('false');
        type(nameField(), 'https', 'Enter');
        expect(nameField().getAttribute('aria-invalid')).toBe('true');
        expect(document.getElementById(nameField().getAttribute('aria-describedby')!)?.textContent).toBe('A profile named https already exists.');
    });

    it('leaving the name field unchanged or empty cancels it', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        fireEvent.blur(nameField());
        expect(screen.queryByLabelText('Profile name')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
        fireEvent.blur(nameField());
        expect(screen.queryByLabelText('Profile name')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'New profile' }));
        type(nameField(), 'Half typed');
        fireEvent.blur(nameField());
        expect(nameField().value).toBe('Half typed');
    });

    it('Escape cancels the delete question; focus goes back to the list', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
        expect(screen.queryByText('Delete profile https?')).toBeNull();
        expect(profileList().getByRole('option', { name: /^https/ })).toBe(document.activeElement);
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(sent).toContainEqual({ type: 'deleteProfile', name: 'https' });
        expect(screen.getByRole('listbox', { name: 'Launch profiles' }).contains(document.activeElement)).toBe(true);
    });

    it('opens launchSettings.json at the path the extension gave', () => {
        const sent = setup();
        fireEvent.click(screen.getByRole('button', { name: 'Open launchSettings.json' }));
        expect(sent).toContainEqual({ type: 'openFile', file: 'C:\\repo\\App\\Properties\\launchSettings.json' });
    });
});
