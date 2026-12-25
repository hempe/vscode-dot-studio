import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { EditorConfigMessage, EditorConfigRequest } from '../../../../types/editorConfig';

const mock = vi.hoisted(() => ({
    root: '',
    edits: [] as Array<{ start: number; end: number; text: string }>,
    commands: [] as unknown[][],
    /** The open document's text follows the edits */
    applyTo: undefined as undefined | ((edits: Array<{ start: number; end: number; text: string }>) => void),
}));

vi.mock('vscode', () => {
    const disposable = { dispose: () => undefined };
    class WorkspaceEdit {
        public readonly replaces: Array<{ range: { start: number; end: number }; text: string }> = [];
        replace(_uri: unknown, range: { start: number; end: number }, text: string): void { this.replaces.push({ range, text }); }
    }
    return {
        WorkspaceEdit,
        Range: class { constructor(public start: number, public end: number) {} },
        Uri: { joinPath: () => ({}) },
        l10n: { t: (message: string, ...args: unknown[]) => message.replace(/\{(\d+)\}/g, (_m, i: string) => String(args[Number(i)])) },
        env: { language: 'zh-cn' },
        commands: { executeCommand: async (...args: unknown[]) => { mock.commands.push(args); } },
        workspace: {
            createFileSystemWatcher: () => ({ dispose: () => undefined, onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable }),
            onDidChangeTextDocument: () => disposable,
            asRelativePath: (file: string) => path.relative(mock.root, file).replace(/\\/g, '/'),
            applyEdit: async (edit: InstanceType<typeof WorkspaceEdit>) => {
                const edits = edit.replaces.map(({ range, text }) => ({ start: range.start, end: range.end, text }));
                mock.edits.push(...edits);
                mock.applyTo?.(edits);
                return true;
            },
        },
    };
});

vi.mock('../../../../services/editorconfig/editorConfigCatalog.json', () => {
    const text = (en: string, zh: string) => ({ en, 'zh-cn': zh, de: en, es: en, 'pt-br': en });
    return {
        default: {
            source: 'test',
            whitespace: [
                { key: 'csharp_new_line_before_open_brace', language: 'csharp', group: text('New line preferences', '新行首选项'), description: text('Braces for types', '类型的大括号'), kind: 'flag', flag: 'types', default: 'true' },
                { key: 'csharp_new_line_before_open_brace', language: 'csharp', group: text('New line preferences', '新行首选项'), description: text('Braces for methods', '方法的大括号'), kind: 'flag', flag: 'methods,local_functions', default: 'true' },
                { key: 'indent_size', language: 'any', group: text('Indentation and spacing', '缩进和间距'), description: text('Indentation Size', '缩进大小'), kind: 'number', values: [{ value: '2', label: text('2', '2') }, { value: '4', label: text('4', '4') }], default: '4' },
            ],
            codeStyle: [{
                key: 'csharp_style_var_elsewhere', language: 'csharp', group: text("'var' preferences", '"var" 首选项'), description: text('Elsewhere', '其他位置'), kind: 'bool',
                values: [{ value: 'true', label: text("Prefer 'var'", '首选 "var"') }, { value: 'false', label: text('Prefer explicit type', '首选显式类型') }], default: 'false', defaultSeverity: 'silent',
            }],
            namingDefaults: [],
        },
    };
});

import { EditorConfigEditorProvider } from '../../../../webview/providers/EditorConfigEditorProvider';

/** A document of the text at `file`, a webview that records what it is sent */
function openEditor(file: string, text: string) {
    const posted: EditorConfigMessage[] = [];
    let receive: (message: EditorConfigRequest) => void = () => undefined;
    let current = text;
    mock.applyTo = edits => {
        current = [...edits].sort((a, b) => b.start - a.start).reduce((result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end), current);
    };
    const document = {
        uri: { fsPath: file, scheme: 'file' },
        getText: () => current,
        positionAt: (offset: number) => offset,
    };
    const panel = {
        webview: {
            options: {}, html: '', cspSource: '', asWebviewUri: () => '',
            postMessage: async (message: EditorConfigMessage) => { posted.push(message); return true; },
            onDidReceiveMessage: (listener: (message: EditorConfigRequest) => void) => { receive = listener; return { dispose: () => undefined }; },
        },
        onDidDispose: () => ({ dispose: () => undefined }),
    };
    new EditorConfigEditorProvider({} as never, async () => undefined).resolveCustomTextEditor(document as never, panel as never);
    const ask = async (request: EditorConfigRequest) => {
        const before = posted.length;
        receive(request);
        await vi.waitFor(() => expect(posted.length).toBeGreaterThan(before));
        return posted[posted.length - 1];
    };
    return { ask, send: (request: EditorConfigRequest) => receive(request), posted, panel };
}

describe('EditorConfigEditorProvider', () => {
    beforeEach(() => {
        mock.root = fs.mkdtempSync(path.join(os.tmpdir(), 'editorconfig-'));
        mock.edits.length = 0;
        mock.commands.length = 0;
    });
    afterEach(() => fs.rmSync(mock.root, { recursive: true, force: true }));

    it('shows the values in effect: this file\'s, a parent folder\'s (up to root = true), the defaults; texts in VS Code\'s language', async () => {
        fs.writeFileSync(path.join(mock.root, '.editorconfig'), '[*.cs]\nindent_size = 8\n');
        fs.mkdirSync(path.join(mock.root, 'repo', 'src'), { recursive: true });
        fs.writeFileSync(path.join(mock.root, 'repo', '.editorconfig'), 'root = true\n[*]\nindent_size = 2\n');
        const { ask, posted } = openEditor(path.join(mock.root, 'repo', 'src', '.editorconfig'), '[*.cs]\n');
        await ask({ type: 'ready' });
        // The second state has the Analyzers tab (the SDK's rules are read after the first)
        await vi.waitFor(() => expect(posted.some(item => item.type === 'state' && !item.state.analyzersLoading)).toBe(true));
        const message = posted[posted.length - 1];
        if (message.type !== 'state') throw new Error(message.type);
        expect(message.state.file).toBe('repo/src/.editorconfig');
        expect(message.state.whitespace[2]).toMatchObject({ description: '缩进大小', value: '2', location: 'repo/.editorconfig' });
        expect(message.state.codeStyle[0]).toMatchObject({ description: '其他位置', value: 'false', severity: 'silent', location: '' });
        expect(message.state.analyzersNote).toBeTruthy();
    });

    it('a change is an edit of the document where Visual Studio writes it (code style with its severity)', async () => {
        const text = 'root = true\n\n[*.cs]\nindent_size = 4\n';
        const { ask } = openEditor(path.join(mock.root, '.editorconfig'), text);
        await ask({ type: 'setValue', id: 'csharp_style_var_elsewhere', value: 'true' });
        expect(mock.edits).toEqual([{ start: text.indexOf('4\n') + 1, end: text.indexOf('4\n') + 1, text: '\ncsharp_style_var_elsewhere = true:silent' }]);
        mock.edits.length = 0;
        await ask({ type: 'setValue', id: 'indent_size', value: '2' });
        expect(mock.edits).toEqual([{ start: text.indexOf('4\n'), end: text.indexOf('4\n') + 1, text: '2' }]);
        mock.edits.length = 0;
        await ask({ type: 'setAnalyzerSeverity', id: 'CA2000', severity: 'error' });
        expect(mock.edits[0].text).toBe('\ndotnet_diagnostic.CA2000.severity = error');
    });

    it('a checkbox of a list option (id key#flag) writes the list', async () => {
        const text = '[*.cs]\n';
        const { ask } = openEditor(path.join(mock.root, '.editorconfig'), text);
        await ask({ type: 'setValue', id: 'csharp_new_line_before_open_brace#types', value: 'false' });
        expect(mock.edits).toEqual([{ start: 6, end: 6, text: '\ncsharp_new_line_before_open_brace = methods,local_functions' }]);
    });

    it('the first state comes before the SDK\'s rules are read; the Analyzers rows follow', async () => {
        let answer: (output: string | undefined) => void = () => undefined;
        const posted: EditorConfigMessage[] = [];
        let receive: (message: EditorConfigRequest) => void = () => undefined;
        const document = { uri: { fsPath: path.join(mock.root, '.editorconfig'), scheme: 'file' }, getText: () => '', positionAt: (offset: number) => offset };
        const panel = {
            webview: {
                options: {}, html: '', cspSource: '', asWebviewUri: () => '',
                postMessage: async (message: EditorConfigMessage) => { posted.push(message); return true; },
                onDidReceiveMessage: (listener: (message: EditorConfigRequest) => void) => { receive = listener; return { dispose: () => undefined }; },
            },
            onDidDispose: () => ({ dispose: () => undefined }),
        };
        const pending = new Promise<string | undefined>(resolve => { answer = resolve; });
        new EditorConfigEditorProvider({} as never, () => pending).resolveCustomTextEditor(document as never, panel as never);
        receive({ type: 'ready' });
        await vi.waitFor(() => expect(posted.length).toBe(1));
        expect(posted[0].type === 'state' && posted[0].state.analyzersLoading).toBe(true);
        answer(undefined);
        await vi.waitFor(() => expect(posted.length).toBe(2));
        expect(posted[1].type === 'state' && posted[1].state.analyzersLoading).toBe(false);
    });

    it('Default for an analyzer rule takes its entry out', async () => {
        const text = '[*.cs]\ndotnet_diagnostic.CA2000.severity = error\nx = 1\n';
        const { ask } = openEditor(path.join(mock.root, '.editorconfig'), text);
        await ask({ type: 'setAnalyzerSeverity', id: 'CA2000', severity: 'default' });
        expect(mock.edits).toEqual([{ start: 7, end: 7 + 'dotnet_diagnostic.CA2000.severity = error\n'.length, text: '' }]);
    });

    it('a value with a line break or a comment character is not written', async () => {
        const { ask, send } = openEditor(path.join(mock.root, '.editorconfig'), '[*.cs]\n');
        send({ type: 'setValue', id: 'indent_size', value: '2\n[*]' });
        send({ type: 'setAnalyzerSeverity', id: 'CA1 = x', severity: 'error' });
        send({ type: 'setValue', id: 'indent_size', value: '3' });
        send({ type: 'setValue', id: 'no_such_option', value: 'true' });
        send({ type: 'setNamingStyle', rule: 'x\ny', style: 'pascal_case' });
        // Requests run in order: once the next one is answered, the two before it are done
        await ask({ type: 'ready' });
        expect(mock.edits).toEqual([]);
    });

    it('Open in Text Editor reopens the file in VS Code\'s text editor', async () => {
        const file = path.join(mock.root, '.editorconfig');
        const { send } = openEditor(file, '');
        send({ type: 'openText' });
        await vi.waitFor(() => expect(mock.commands).toEqual([['vscode.openWith', expect.objectContaining({ fsPath: file }), 'default']]));
    });
});
