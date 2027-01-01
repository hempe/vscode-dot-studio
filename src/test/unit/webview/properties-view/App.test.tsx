import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/properties-view/App';
import { ProjectPropertiesRequest, ProjectPropertiesState } from '../../../../types/projectProperties';
import { PROPERTY_CATALOG, PROPERTY_PAGES } from '../../../../services/project/properties/propertyCatalog';
import * as fs from 'fs';
import * as path from 'path';
import { projectPropertiesRequests, ProjectPropertiesMessage } from '../../../../types/projectProperties';
import { pageContract, requestContract } from '../../helpers/contractTest';

const root = path.join(__dirname, '../../../../..');
const text = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const en = JSON.parse(text('l10n/bundle.l10n.json')) as Record<string, string>;
const zh = JSON.parse(text('l10n/bundle.l10n.zh-cn.json')) as Record<string, string>;

const state = (overrides: Partial<ProjectPropertiesState> = {}): ProjectPropertiesState => ({
    projectName: 'App', projectPath: '/repo/App/App.csproj', launchSettingsPath: '/repo/App/Properties/launchSettings.json', configuration: 'Debug', frameworks: ['net8.0'], framework: 'net8.0', evaluation: 'done', profiles: [],
    buildEvents: { pre: { command: '', form: 'none' }, post: { command: 'echo old', form: 'target', line: 12 } },
    properties: [
        { tag: 'Nullable', origin: 'declared', value: 'enable', editable: true, canOverride: false, declaredLine: 3 },
        { tag: 'Authors', origin: 'inherited', value: 'Contoso', editable: false, canOverride: true, inheritedFrom: { file: '/repo/Directory.Build.props', line: 2 }, note: 'Inherited from {0}.', noteArgs: ['Directory.Build.props'] },
        { tag: 'TreatWarningsAsErrors', origin: 'overridden', value: 'true', editable: false, canOverride: false, overriddenBy: { file: '/repo/Directory.Build.targets', line: 2 } },
        { tag: 'AssemblyName', origin: 'declared', value: 'App', editable: true, canOverride: false, declaredLine: 4 },
        { tag: 'LangVersion', origin: 'conditioned', value: '12.0', editable: false, canOverride: false, declaredLine: 7, note: 'Declared under a condition. Edit the project file directly.' },
        { tag: 'Version', origin: 'unknown', value: '', editable: false, canOverride: true, note: 'Not verified — MSBuild has not reported this project\'s evaluated properties.' },
        { tag: 'GeneratePackageOnBuild', origin: 'default', value: 'false', editable: true, canOverride: false },
    ],
    ...overrides,
});
const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
function setup(initial = state()) {
    const sent: ProjectPropertiesRequest[] = [];
    render(<App api={{ postMessage: (request: ProjectPropertiesRequest) => sent.push(request) }} />);
    send({ type: 'state', state: initial });
    return sent;
}
const choose = (label: string, option: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: label }));
    fireEvent.click(screen.getByRole('option', { name: option }));
};
const badgeOf = (label: string) => screen.getByLabelText(label).closest('.pp-field')?.querySelector('.pp-badge')?.textContent;
const page = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

describe('Properties tab', () => {
    it('asks for the state when it opens', () => {
        const sent: ProjectPropertiesRequest[] = [];
        render(<App api={{ postMessage: (r: ProjectPropertiesRequest) => sent.push(r) }} />);
        expect(sent).toEqual([{ type: 'ready' }]);
    });

    it("shows Visual Studio's pages and switches between them", () => {
        setup();
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Application', 'Build', 'Package', 'Debug']);
        expect(screen.getByRole('tab', { name: 'Application' }).getAttribute('aria-selected')).toBe('true');
        expect(screen.getByRole('heading', { name: 'General' })).toBeTruthy();
        page('Build');
        expect(screen.getByLabelText('Nullable')).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Errors and warnings' })).toBeTruthy();
        expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(screen.getByRole('tab', { name: 'Build' }).id);
    });

    it('moves between the pages with the arrow keys', () => {
        setup();
        const tabs = () => screen.getAllByRole('tab');
        fireEvent.keyDown(tabs()[0], { key: 'ArrowDown' });
        expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
        expect(document.activeElement).toBe(tabs()[1]);
        fireEvent.keyDown(tabs()[1], { key: 'End' });
        expect(tabs()[3].getAttribute('aria-selected')).toBe('true');
        fireEvent.keyDown(tabs()[3], { key: 'ArrowDown' });
        expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
        fireEvent.keyDown(tabs()[0], { key: 'ArrowUp' });
        expect(tabs()[3].getAttribute('aria-selected')).toBe('true');
        expect(tabs().map(tab => tab.tabIndex)).toEqual([-1, -1, -1, 0]);
    });

    it('shows the project, the configuration and each field with its origin', () => {
        setup();
        expect(screen.getByRole('heading', { name: 'App' })).toBeTruthy();
        expect(screen.getByText(/Configuration: Debug/)).toBeTruthy();
        expect(badgeOf('Assembly name')).toBe('Set here');
        page('Package');
        expect(badgeOf('Authors')).toBe('Inherited');
        expect(badgeOf('Package version')).toBe('Not verified');
        expect(badgeOf('Generate NuGet package on build')).toBe('Default');
        expect(screen.getByText('Inherited from Directory.Build.props.')).toBeTruthy();
    });

    it('writes a declared value when it changes', () => {
        const sent = setup();
        page('Build');
        choose('Nullable', 'disable');
        expect(sent).toContainEqual({ type: 'setProperty', tag: 'Nullable', value: 'disable' });
    });

    it('writes a text field on Enter and on blur, only when it changed; Escape puts the value back', () => {
        const sent = setup();
        const field = screen.getByLabelText('Assembly name') as HTMLInputElement;
        fireEvent.blur(field);
        expect(sent.filter(r => r.type === 'setProperty')).toEqual([]);
        fireEvent.change(field, { target: { value: 'Other' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(sent).toContainEqual({ type: 'setProperty', tag: 'AssemblyName', value: 'Other' });
        fireEvent.change(field, { target: { value: 'Third' } });
        fireEvent.keyDown(field, { key: 'Escape' });
        expect(field.value).toBe('App');
        fireEvent.change(field, { target: { value: 'Fourth' } });
        fireEvent.blur(field);
        expect(sent).toContainEqual({ type: 'setProperty', tag: 'AssemblyName', value: 'Fourth' });
    });

    it('Enter then blur writes once', () => {
        const sent = setup();
        const field = screen.getByLabelText('Assembly name');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'Other' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        fireEvent.blur(field);
        expect(sent.filter(r => r.type === 'setProperty')).toEqual([{ type: 'setProperty', tag: 'AssemblyName', value: 'Other' }]);
    });

    it('a value written and cleared before the new state comes is written as cleared (#104)', () => {
        const sent = setup(state({ properties: [{ tag: 'AssemblyName', origin: 'default', value: '', editable: true, canOverride: false }] }));
        const field = screen.getByLabelText('Assembly name');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'Typed' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        // The extension's new state (AssemblyName = Typed) has not come yet
        fireEvent.change(field, { target: { value: '' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(sent.filter(r => r.type === 'setProperty')).toEqual([
            { type: 'setProperty', tag: 'AssemblyName', value: 'Typed' },
            { type: 'setProperty', tag: 'AssemblyName', value: '' },
        ]);
    });

    it('a value typed while MSBuild evaluates again (the field locked meanwhile) is written once it can be (#119)', () => {
        const editable = { tag: 'PackageLicenseExpression', origin: 'default' as const, value: '', editable: true, canOverride: false };
        const sent = setup(state({ properties: [editable] }));
        page('Package');
        const field = screen.getByLabelText('License expression') as HTMLInputElement;
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'MIT' } });
        // Another field's change made the extension ask MSBuild again: undeclared fields are not verified until it answers
        send({ type: 'state', state: state({ evaluation: 'pending', properties: [{ tag: 'PackageLicenseExpression', origin: 'unknown', value: '', editable: false, canOverride: true }] }) });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(field.value).toBe('MIT');
        expect(sent.filter(r => r.type === 'setProperty' || r.type === 'overrideProperty')).toEqual([]);
        // MSBuild answers: the field is the SDK's default again, and the typed value is written
        send({ type: 'state', state: state({ properties: [editable] }) });
        expect(sent.filter(r => r.type === 'setProperty')).toEqual([{ type: 'setProperty', tag: 'PackageLicenseExpression', value: 'MIT' }]);
        fireEvent.blur(field);
        expect(sent.filter(r => r.type === 'setProperty')).toHaveLength(1);
    });

    it('a value typed while MSBuild evaluates is dropped when the answer locks the field (inherited)', () => {
        const editable = { tag: 'PackageLicenseExpression', origin: 'default' as const, value: '', editable: true, canOverride: false };
        const sent = setup(state({ properties: [editable] }));
        page('Package');
        const field = screen.getByLabelText('License expression') as HTMLInputElement;
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'MIT' } });
        send({ type: 'state', state: state({ evaluation: 'pending', properties: [{ tag: 'PackageLicenseExpression', origin: 'unknown', value: '', editable: false, canOverride: true }] }) });
        fireEvent.keyDown(field, { key: 'Enter' });
        send({ type: 'state', state: state({ properties: [{ tag: 'PackageLicenseExpression', origin: 'inherited', value: 'Apache-2.0', editable: false, canOverride: true, inheritedFrom: { file: '/repo/Directory.Build.props', line: 3 } }] }) });
        expect(sent.filter(r => r.type === 'setProperty' || r.type === 'overrideProperty')).toEqual([]);
    });

    it('a new state does not overwrite what is being typed', () => {
        setup();
        const field = screen.getByLabelText('Assembly name') as HTMLInputElement;
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'Typed' } });
        const next = state();
        send({ type: 'state', state: { ...next, properties: next.properties.map(p => p.tag === 'AssemblyName' ? { ...p, value: 'FromDisk' } : p) } });
        expect(field.value).toBe('Typed');
    });

    it('a field that is not being edited takes the new value', () => {
        setup();
        const next = state();
        send({ type: 'state', state: { ...next, properties: next.properties.map(p => p.tag === 'AssemblyName' ? { ...p, value: 'FromDisk' } : p) } });
        expect((screen.getByLabelText('Assembly name') as HTMLInputElement).value).toBe('FromDisk');
    });

    it('a declared editable value offers no Show in project file (Visual Studio does not)', () => {
        setup();
        expect(screen.queryByRole('button', { name: 'Show Assembly name in project file' })).toBeNull();
    });

    it('writes a checkbox at once', () => {
        const sent = setup();
        page('Package');
        fireEvent.click(screen.getByLabelText('Generate NuGet package on build'));
        expect(sent).toContainEqual({ type: 'setProperty', tag: 'GeneratePackageOnBuild', value: 'true' });
    });

    it('Clear removes a declared value', () => {
        const sent = setup();
        page('Build');
        fireEvent.click(screen.getByRole('button', { name: 'Clear Nullable' }));
        expect(sent).toContainEqual({ type: 'clearProperty', tag: 'Nullable' });
    });

    it('shows an inherited value read only with its file and Override here', () => {
        const sent = setup();
        page('Package');
        expect((screen.getByLabelText('Authors') as HTMLInputElement).readOnly).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Directory.Build.props' }));
        expect(sent).toContainEqual({ type: 'openFile', file: '/repo/Directory.Build.props', line: 2 });
        fireEvent.click(screen.getByRole('button', { name: 'Override here' }));
        expect(sent).toContainEqual({ type: 'overrideProperty', tag: 'Authors', value: 'Contoso' });
    });

    it('a value MSBuild has not verified is edited only after Edit anyway, and then written as an override', () => {
        const sent = setup();
        page('Package');
        const field = screen.getByLabelText('Package version') as HTMLInputElement;
        expect(field.readOnly).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Edit anyway' }));
        expect(field.readOnly).toBe(false);
        expect(document.activeElement).toBe(field);
        fireEvent.change(field, { target: { value: '2.0.0' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(sent).toContainEqual({ type: 'overrideProperty', tag: 'Version', value: '2.0.0' });
    });

    // MSBuild's answer, or the override written, takes away the focused button: the keyboard user stays at the field, not the page
    const answered = (tag: string, status: object) => state({ properties: state().properties.map(p => p.tag === tag ? { ...p, ...status } : p) });
    it.each([
        ['Edit anyway', 'Version', 'Package version', { origin: 'default', value: '1.0.0', editable: true, canOverride: false, note: undefined }],
        ['Override here', 'Authors', 'Authors', { origin: 'declared', value: 'Contoso', editable: true, canOverride: false, inheritedFrom: undefined, note: undefined }],
    ])('the focus on %s moves to its field when the state takes the button away', (button, tag, label, status) => {
        setup();
        page('Package');
        screen.getByRole('button', { name: button }).focus();
        send({ type: 'state', state: answered(tag, status) });
        expect(screen.queryByRole('button', { name: button })).toBeNull();
        expect(document.activeElement).toBe(screen.getByLabelText(label));
    });

    it("the focus moves to the field's remaining button when the field stays disabled", () => {
        setup();
        page('Build');
        send({ type: 'state', state: answered('TreatWarningsAsErrors', { origin: 'unknown', canOverride: true, overriddenBy: undefined }) });
        screen.getByRole('button', { name: 'Edit anyway' }).focus();
        send({ type: 'state', state: state() });
        expect(screen.queryByRole('button', { name: 'Edit anyway' })).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Directory.Build.targets' }));
    });

    it('a button that goes while the focus is elsewhere leaves the focus where it is', () => {
        setup();
        page('Package');
        screen.getByRole('button', { name: 'Edit anyway' }).focus();
        screen.getByLabelText('Authors').focus();
        send({ type: 'state', state: answered('Version', { origin: 'default', value: '1.0.0', editable: true, canOverride: false, note: undefined }) });
        expect(document.activeElement).toBe(screen.getByLabelText('Authors'));
    });

    it('says when Directory.Build.targets overrides a value, with the file', () => {
        const sent = setup();
        page('Build');
        expect(screen.getByText(/Set after the project file by Directory.Build.targets/)).toBeTruthy();
        expect(badgeOf('Treat warnings as errors')).toBe('Overridden');
        expect((screen.getByLabelText('Treat warnings as errors') as HTMLInputElement).disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Directory.Build.targets' }));
        expect(sent).toContainEqual({ type: 'openFile', file: '/repo/Directory.Build.targets', line: 2 });
    });

    it('a conditional declaration is read only and shown in the project file', () => {
        const sent = setup();
        page('Build');
        expect(badgeOf('Language version')).toBe('Conditional');
        expect((screen.getByLabelText('Language version') as HTMLInputElement).readOnly).toBe(true);
        expect(screen.getByText('Declared under a condition. Edit the project file directly.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Show Language version in project file' }));
        expect(sent).toContainEqual({ type: 'openFile', file: '/repo/App/App.csproj', line: 7 });
    });

    it('offers the framework picker only for a multi-targeted project', () => {
        const { unmount } = render(<App api={{ postMessage: () => undefined }} />);
        send({ type: 'state', state: state() });
        expect(screen.queryByRole('combobox', { name: 'Target framework to show' })).toBeNull();
        unmount();
        const sent = setup(state({ frameworks: ['net8.0', 'net10.0'] }));
        choose('Target framework to show', 'net10.0');
        expect(sent).toContainEqual({ type: 'selectFramework', framework: 'net10.0' });
    });

    it('says MSBuild is evaluating', () => {
        setup(state({ evaluation: 'pending' }));
        expect(screen.getByText(/Asking MSBuild/)).toBeTruthy();
    });

    it('says when MSBuild failed', () => {
        setup(state({ evaluation: 'failed' }));
        expect(screen.getByText(/MSBuild did not answer/)).toBeTruthy();
    });

    it('says when the open project file has unsaved changes', () => {
        setup(state({ evaluation: 'outdated' }));
        expect(screen.getByText('The project file has unsaved changes: save it to see the values MSBuild uses.')).toBeTruthy();
    });

    it('shows why the project file cannot be read instead of the pages', () => {
        setup(state({ properties: [], evaluation: 'failed', projectError: 'The project file cannot be read: {0}', projectErrorArgs: ['EACCES'] }));
        expect(screen.getByRole('alert').textContent).toContain('The project file cannot be read: EACCES');
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.queryByText(/MSBuild did not answer/)).toBeNull();
    });

    describe('Build > Events', () => {
        it("shows Visual Studio's pre-build and post-build events and when to run the post-build event, in that order", () => {
            setup(state({ properties: [{ tag: 'RunPostBuildEvent', origin: 'default', value: '', editable: true, canOverride: false }] }));
            page('Build');
            const group = screen.getByRole('heading', { name: 'Events' }).closest('section')!;
            expect([...group.querySelectorAll('.pp-label label')].map(label => label.textContent)).toEqual(['Pre-build event', 'Post-build event', 'When to run the post-build event']);
            expect((screen.getByLabelText('Pre-build event') as HTMLTextAreaElement).value).toBe('');
            expect((screen.getByLabelText('Post-build event') as HTMLTextAreaElement).value).toBe('echo old');
            // Not set: the default Visual Studio shows
            expect(screen.getByRole('combobox', { name: 'When to run the post-build event' }).textContent).toContain('On successful build');
            expect(group.textContent).toContain('$(TargetPath)');
        });

        it('writes an event of several lines when the field is left, not on Enter', () => {
            const sent = setup();
            page('Build');
            const field = screen.getByLabelText('Pre-build event');
            fireEvent.focus(field);
            fireEvent.change(field, { target: { value: 'echo one\necho two\n' } });
            fireEvent.keyDown(field, { key: 'Enter' });
            expect(sent.filter(r => r.type === 'setBuildEvent')).toEqual([]);
            fireEvent.blur(field);
            expect(sent).toContainEqual({ type: 'setBuildEvent', event: 'pre', command: 'echo one\necho two' });
        });

        it('an emptied event is written as empty (the target is removed)', () => {
            const sent = setup();
            page('Build');
            const field = screen.getByLabelText('Post-build event');
            fireEvent.focus(field);
            fireEvent.change(field, { target: { value: '' } });
            fireEvent.blur(field);
            expect(sent).toContainEqual({ type: 'setBuildEvent', event: 'post', command: '' });
        });

        it('an event written and emptied before the new state comes is written as empty (#104)', () => {
            const sent = setup();
            page('Build');
            const field = screen.getByLabelText('Pre-build event');
            fireEvent.focus(field);
            fireEvent.change(field, { target: { value: 'echo one' } });
            fireEvent.blur(field);
            fireEvent.focus(field);
            fireEvent.change(field, { target: { value: '' } });
            fireEvent.blur(field);
            expect(sent.filter(r => r.type === 'setBuildEvent')).toEqual([
                { type: 'setBuildEvent', event: 'pre', command: 'echo one' },
                { type: 'setBuildEvent', event: 'pre', command: '' },
            ]);
        });

        it('a conditioned event is read only, with its condition and the line in the project file', () => {
            const sent = setup(state({ buildEvents: { pre: { command: '', form: 'none' }, post: { command: 'echo win', form: 'target', line: 12, readOnly: 'conditioned', conditions: ["'$(OS)' == 'Windows_NT'"] } } }));
            page('Build');
            expect((screen.getByLabelText('Post-build event') as HTMLTextAreaElement).readOnly).toBe(true);
            expect(screen.getByText("Condition: '$(OS)' == 'Windows_NT'")).toBeTruthy();
            expect(screen.getByText('The build event runs under a condition. Edit the project file.')).toBeTruthy();
            fireEvent.click(screen.getByRole('button', { name: 'Show Post-build event in project file' }));
            expect(sent).toContainEqual({ type: 'openFile', file: '/repo/App/App.csproj', line: 12 });
        });

        it('shows a refused event write next to the field', () => {
            setup();
            page('Build');
            send({ type: 'writeResult', tag: 'buildEvent:post', ok: false, message: 'The project file changed while saving. Try again.' });
            expect(screen.getByLabelText('Post-build event').closest('.pp-field')?.textContent).toContain('The project file changed while saving. Try again.');
        });
    });

    it('a refused write with a line offers it in the project file', () => {
        const sent = setup();
        page('Build');
        send({ type: 'writeResult', tag: 'Nullable', ok: false, message: 'The value spans several lines. Edit the project file.', line: 9 });
        fireEvent.click(screen.getByRole('button', { name: 'Show the line in the project file' }));
        expect(sent).toContainEqual({ type: 'openFile', file: '/repo/App/App.csproj', line: 9 });
    });

    it('sends the same value again after the write was refused', () => {
        const sent = setup();
        const field = screen.getByLabelText('Assembly name');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'Other' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        send({ type: 'writeResult', tag: 'AssemblyName', ok: false, message: 'The change was not written.' });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(sent.filter(r => r.type === 'setProperty')).toEqual([
            { type: 'setProperty', tag: 'AssemblyName', value: 'Other' },
            { type: 'setProperty', tag: 'AssemblyName', value: 'Other' },
        ]);
    });

    it('shows a refused write next to the field, and forgets it when a write succeeds', () => {
        setup();
        page('Build');
        send({ type: 'writeResult', tag: 'Nullable', ok: false, message: 'The value is set under a condition ({0}). Edit the project file.', messageArgs: ["'$(X)' == ''"] });
        expect(screen.getByText("The value is set under a condition ('$(X)' == ''). Edit the project file.")).toBeTruthy();
        send({ type: 'writeResult', tag: 'Nullable', ok: true });
        expect(screen.queryByText(/The value is set under a condition/)).toBeNull();
    });
});

describe('Properties tab translations', () => {
    const missing = (keys: string[]) => keys.filter(key => !(key in en) || !(key in zh));

    it('has every page, group, label, description and placeholder of the catalog in both bundles', () => {
        expect(missing([
            ...PROPERTY_PAGES.flatMap(p => [p.title, ...p.groups.map(g => g.title)]),
            ...PROPERTY_CATALOG.flatMap(d => [d.label, d.description, d.placeholder, ...Object.values(d.valueLabels ?? {})].filter((s): s is string => !!s)),
        ])).toEqual([]);
    });

    it('has every note of the classification and every message of the service in both bundles', () => {
        const notes = [...text('src/services/project/properties/propertyClassification.ts').matchAll(/(?:note:|\? |: |return )\s*"([^"]+)"/g)].map(m => m[1])
            .filter(s => /[.]$/.test(s));
        const messages = [...text('src/services/project/properties/projectPropertiesService.ts').matchAll(/fail\('((?:[^'\\]|\\.)*)'/g)].map(m => m[1]);
        expect(notes.length).toBeGreaterThan(8);
        expect(messages.length).toBeGreaterThan(10);
        expect(missing([...notes, ...messages])).toEqual([]);
    });
});

describe('the contract with ProjectPropertiesPanel', () => {
    requestContract(projectPropertiesRequests, {
        ready: { type: 'ready' },
        setProperty: { type: 'setProperty', tag: 'Nullable', value: 'enable' },
        overrideProperty: { type: 'overrideProperty', tag: 'LangVersion', value: 'latest' },
        clearProperty: { type: 'clearProperty', tag: 'LangVersion' },
        setBuildEvent: { type: 'setBuildEvent', event: 'post', command: 'echo done' },
        selectFramework: { type: 'selectFramework', framework: 'net8.0' },
        openFile: { type: 'openFile', file: '/repo/App/App.csproj', line: 3 },
        addProfile: { type: 'addProfile', name: 'Staging' },
        renameProfile: { type: 'renameProfile', name: 'Staging', newName: 'Test' },
        duplicateProfile: { type: 'duplicateProfile', name: 'Test', newName: 'Test 2' },
        deleteProfile: { type: 'deleteProfile', name: 'Test 2' },
        setProfileFields: { type: 'setProfileFields', name: 'Test', fields: { commandName: 'Project', launchBrowser: true, dotnetRunMessages: true } as never },
    });
    pageContract<ProjectPropertiesMessage>({
        state: { type: 'state', state: state() },
        writeResult: { type: 'writeResult', tag: 'Nullable', ok: false, message: 'The change was not written.', messageArgs: [], line: 7 },
    }, () => { setup(); });
});
