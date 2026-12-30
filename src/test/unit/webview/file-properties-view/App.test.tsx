import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as fs from 'fs';
import * as path from 'path';
import { App } from '../../../../webview/file-properties-view/App';
import { resetTranslations } from '../../../../webview/shared/i18n';
import { FILE_METADATA } from '../../../../types/fileMetadataCatalog';
import type { FileMetadataStatus, FilePropertiesRequest, FilePropertiesState } from '../../../../types/fileProperties';
import { filePropertiesRequests, FilePropertiesMessage } from '../../../../types/fileProperties';
import { pageContract, requestContract } from '../../helpers/contractTest';

const root = path.join(__dirname, '../../../../..');
const text = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const en = JSON.parse(text('l10n/bundle.l10n.json')) as Record<string, string>;
const zh = JSON.parse(text('l10n/bundle.l10n.zh-cn.json')) as Record<string, string>;

const metadata = (overrides: Partial<Record<string, Partial<FileMetadataStatus>>> = {}): FileMetadataStatus[] =>
    FILE_METADATA.map(definition => ({ name: definition.name, value: '', origin: 'default', ...overrides[definition.name] }));
const state = (overrides: Partial<FilePropertiesState> = {}): FilePropertiesState => ({
    fileName: 'data.json', fullPath: '/repo/App/data.json', projectName: 'App', projectPath: '/repo/App/App.csproj',
    itemType: 'None', itemTypes: ['Compile', 'Content', 'EmbeddedResource', 'None'], metadata: metadata(), linked: false, evaluation: 'done',
    ...overrides,
});
const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
function setup(initial: FilePropertiesState | undefined = state()) {
    const sent: FilePropertiesRequest[] = [];
    render(<App api={{ postMessage: (request: FilePropertiesRequest) => sent.push(request) }} />);
    if (initial) {
        send({ type: 'state', state: initial });
    }
    return sent;
}
const choose = (label: string, option: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: label }));
    fireEvent.click(screen.getByRole('option', { name: option }));
};
const shown = (label: string) => screen.getByRole('combobox', { name: label }).textContent;
const badgeOf = (label: string) => screen.getByLabelText(label).closest('.pp-field')?.querySelector('.pp-badge')?.textContent;

afterEach(() => {
    cleanup();
    document.getElementById('shinobi-l10n')?.remove();
    resetTranslations();
});

describe('file Properties tab', () => {
    it('asks for the state when it opens', () => {
        expect(setup(undefined)).toEqual([{ type: 'ready' }]);
    });

    it('shows the file, its project, the Advanced and Misc groups with Visual Studio\'s fields', () => {
        setup();
        expect(screen.getByRole('heading', { name: 'data.json' })).toBeTruthy();
        expect(screen.getByText('Project: App')).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Advanced' })).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Misc' })).toBeTruthy();
        expect(shown('Build Action')).toContain('None');
        expect(screen.getByLabelText('Custom Tool')).toBeTruthy();
        expect(screen.getByLabelText('Custom Tool Namespace')).toBeTruthy();
        expect(screen.getByText('/repo/App/data.json')).toBeTruthy();
        expect(screen.queryByText('Linked file')).toBeNull();
    });

    it('marks a linked file', () => {
        setup(state({ linked: true }));
        expect(screen.getByText('Linked file')).toBeTruthy();
    });

    it('Copy to Output Directory: empty is "Do not copy", the badge tells where the value comes from', () => {
        setup(state({ metadata: metadata({ Generator: { value: 'ResXFileCodeGenerator', origin: 'declared', line: 4 } }) }));
        expect(shown('Copy to Output Directory')).toContain('Do not copy');
        expect(badgeOf('Custom Tool')).toBe('Set here');
        expect(badgeOf('Custom Tool Namespace')).toBe('Default');
    });

    it('shows a value it does not offer (Copy if different, a typo) as an extra option', () => {
        setup(state({ metadata: metadata({ CopyToOutputDirectory: { value: 'IfDifferent', origin: 'declared' } }) }));
        expect(shown('Copy to Output Directory')).toContain('Copy if different');
        fireEvent.click(screen.getByRole('combobox', { name: 'Copy to Output Directory' }));
        expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Copy if different', 'Do not copy', 'Copy always', 'Copy if newer']);
        cleanup();
        setup(state({ metadata: metadata({ CopyToOutputDirectory: { value: 'Sometimes', origin: 'declared' } }) }));
        expect(shown('Copy to Output Directory')).toContain('Sometimes');
    });

    it('sends a new Build Action and a new copy value, not the one already set', () => {
        const sent = setup();
        choose('Build Action', 'Content');
        choose('Copy to Output Directory', 'Copy if newer');
        choose('Copy to Output Directory', 'Do not copy');
        expect(sent.slice(1)).toEqual([
            { type: 'setItemType', itemType: 'Content' },
            { type: 'setMetadata', name: 'CopyToOutputDirectory', value: 'PreserveNewest' },
        ]);
    });

    it('a text field writes on blur and on Enter, once, only when the value changed; Escape puts it back', () => {
        const sent = setup(state({ metadata: metadata({ Generator: { value: 'Old', origin: 'declared' } }) }));
        const input = screen.getByLabelText('Custom Tool') as HTMLInputElement;
        fireEvent.focus(input);
        fireEvent.blur(input);
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Old' } });
        fireEvent.blur(input);
        expect(sent.slice(1)).toEqual([]);

        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Gen' } });
        expect(sent.slice(1)).toEqual([]);
        fireEvent.keyDown(input, { key: 'Enter' });
        fireEvent.blur(input);
        expect(sent.slice(1)).toEqual([{ type: 'setMetadata', name: 'Generator', value: 'Gen' }]);

        const namespace = screen.getByLabelText('Custom Tool Namespace') as HTMLInputElement;
        fireEvent.focus(namespace);
        fireEvent.change(namespace, { target: { value: 'Typo' } });
        fireEvent.keyDown(namespace, { key: 'Escape' });
        fireEvent.blur(namespace);
        expect(namespace.value).toBe('');
        expect(sent).toHaveLength(2);
    });

    it('a value written and cleared before the new state comes is written as cleared (#104)', () => {
        const sent = setup();
        const input = screen.getByLabelText('Custom Tool') as HTMLInputElement;
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Gen' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        // The extension's new state (Generator = Gen) has not come yet
        fireEvent.change(input, { target: { value: '  ' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        fireEvent.blur(input);
        expect(sent.slice(1)).toEqual([
            { type: 'setMetadata', name: 'Generator', value: 'Gen' },
            { type: 'setMetadata', name: 'Generator', value: '' },
        ]);
    });

    it('a value only padded with spaces is not a change', () => {
        const sent = setup(state({ metadata: metadata({ Generator: { value: 'Gen', origin: 'declared' } }) }));
        const input = screen.getByLabelText('Custom Tool') as HTMLInputElement;
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: ' Gen ' } });
        fireEvent.blur(input);
        expect(sent.slice(1)).toEqual([]);
    });

    it('waits for MSBuild before writing: pending disables the fields and says so', () => {
        setup(state({ evaluation: 'pending' }));
        expect(screen.getByRole('status').textContent).toBe('Asking MSBuild for the item of the file...');
        expect((screen.getByRole('combobox', { name: 'Build Action' }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByLabelText('Custom Tool') as HTMLInputElement).readOnly).toBe(true);
    });

    it('says when MSBuild did not answer, and when the project file has unsaved changes', () => {
        setup(state({ evaluation: 'failed' }));
        expect(screen.getByRole('status').textContent).toBe('MSBuild did not answer: the values shown are the ones in the project file.');
        send({ type: 'state', state: state({ evaluation: 'outdated' }) });
        expect(screen.getByRole('status').textContent).toBe('The project file has unsaved changes: save it to see the values MSBuild uses.');
        expect((screen.getByRole('combobox', { name: 'Build Action' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('a file the project does not contain: the reason, File Name and Full Path only', () => {
        setup(state({
            itemType: undefined, readOnly: '{0} is not part of the project: include it in the project to set its properties.', readOnlyArgs: ['data.json'],
        }));
        expect(screen.getByRole('status').textContent).toBe('data.json is not part of the project: include it in the project to set its properties.');
        expect(screen.queryByRole('heading', { name: 'Advanced' })).toBeNull();
        expect(screen.getByRole('heading', { name: 'Misc' })).toBeTruthy();
    });

    it('a value under a condition: a note with a link to its line', () => {
        const sent = setup(state({ metadata: metadata({ CopyToOutputDirectory: { value: 'Always', origin: 'declared', conditioned: true, line: 9 } }) }));
        expect(screen.getByText(/Set under a condition in the project file/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Show Copy to Output Directory in project file' }));
        expect(sent[sent.length - 1]).toEqual({ type: 'openFile', file: '/repo/App/App.csproj', line: 9 });
    });

    it('shows a refused write at its field with a link to the line, and forgets it on the next write or another file', () => {
        const sent = setup();
        send({ type: 'writeResult', tag: 'ItemType', ok: false, message: '{0} is included under a condition in the project file: change its Build Action there.', messageArgs: ['data.json'], line: 6 });
        expect(screen.getByRole('alert').textContent).toContain('data.json is included under a condition in the project file: change its Build Action there.');
        fireEvent.click(screen.getByRole('button', { name: 'Show the line in the project file' }));
        expect(sent[sent.length - 1]).toEqual({ type: 'openFile', file: '/repo/App/App.csproj', line: 6 });

        choose('Build Action', 'Content');
        expect(screen.queryByRole('alert')).toBeNull();

        send({ type: 'writeResult', tag: 'Generator', ok: false, message: '{0} changed while saving. Try again.', messageArgs: ['App.csproj'] });
        expect(screen.getByRole('alert').textContent).toBe('App.csproj changed while saving. Try again.');
        send({ type: 'state', state: state() });
        expect(screen.getByRole('alert')).toBeTruthy();
        send({ type: 'state', state: state({ fileName: 'Program.cs', fullPath: '/repo/App/Program.cs' }) });
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByRole('heading', { name: 'Program.cs' })).toBeTruthy();
    });

    it('speaks Chinese when VS Code does', () => {
        const script = document.createElement('script');
        script.id = 'shinobi-l10n';
        script.type = 'application/json';
        script.textContent = JSON.stringify(zh);
        document.body.appendChild(script);
        resetTranslations();
        setup(state({ linked: true }));
        expect(screen.getByRole('heading', { name: '杂项' })).toBeTruthy();
        expect(screen.getByRole('combobox', { name: '生成操作' })).toBeTruthy();
        expect(shown('复制到输出目录')).toContain('不复制');
        expect(screen.getByText('链接的文件')).toBeTruthy();
    });
});

describe('file Properties tab translations', () => {
    const missing = (keys: string[]) => keys.filter(key => !(key in en) || !(key in zh));

    it('has every label, description and value label of the fields, and every message of the service, in both bundles', () => {
        const messages = [...text('src/services/project/items/filePropertiesService.ts').matchAll(/(?:fail\(|readOnly: )'((?:[^'\\]|\\.)*)'/g)].map(m => m[1]);
        const app = [...text('src/webview/file-properties-view/App.tsx').matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map(m => m[1]);
        expect(messages.length).toBeGreaterThan(5);
        expect(missing([
            ...FILE_METADATA.flatMap(d => [d.label, d.description, ...Object.values(d.valueLabels ?? {})]),
            ...messages, ...app,
        ])).toEqual([]);
    });
});

describe('the contract with FilePropertiesPanel', () => {
    requestContract(filePropertiesRequests, {
        ready: { type: 'ready' },
        setItemType: { type: 'setItemType', itemType: 'Content' },
        setMetadata: { type: 'setMetadata', name: 'CopyToOutputDirectory', value: 'PreserveNewest' },
        openFile: { type: 'openFile', file: '/repo/App/App.csproj', line: 12 },
    });
    pageContract<FilePropertiesMessage>({
        state: { type: 'state', state: state() },
        writeResult: { type: 'writeResult', tag: 'CopyToOutputDirectory', ok: false, message: 'The change was not written.', line: 4 },
    }, () => {
        render(<App api={{ postMessage: () => undefined }} />);
        send({ type: 'state', state: state() });
    });
});
