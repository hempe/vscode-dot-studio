const settings: Record<string, boolean> = {};
const clipboard: string[] = [];
const opened: string[] = [];
const shown: { file: string; line: number; character: number }[] = [];
vi.mock('vscode', () => ({
    env: {
        clipboard: { writeText: async (text: string) => { clipboard.push(text); } },
        openExternal: async (uri: { toString(): string }) => { opened.push(uri.toString()); return true; },
    },
    window: {
        showTextDocument: async (uri: { fsPath: string }, options: { selection: { start: { line: number; character: number } } }) => {
            shown.push({ file: uri.fsPath, line: options.selection.start.line, character: options.selection.start.character });
        },
    },
    Position: class { constructor(readonly line: number, readonly character: number) { } },
    Range: class { constructor(readonly start: unknown, readonly end: unknown) { } },
    workspace: {
        getConfiguration: () => ({ get: (key: string, fallback: boolean) => settings[key] ?? fallback, inspect: () => undefined }),
        onDidChangeConfiguration: () => ({ dispose: () => undefined }),
    },
    commands: { executeCommand: async () => undefined },
    Uri: { joinPath: () => ({}), parse: (value: string) => ({ toString: () => value }), file: (fsPath: string) => ({ fsPath }) },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/ErrorListWebview', () => ({ ErrorListWebview: { getHtmlForWebview: () => '' } }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { beforeEach, describe, expect, test, vi } from "vitest";

import { ErrorListViewProvider } from '../../../../webview/providers/ErrorListViewProvider';

const errors = (file: string, count: number) => ({
    uri: { fsPath: file },
    diagnostics: Array.from({ length: count }, () => ({ severity: 'error', message: 'broken', range: { start: { line: 0, character: 0 } } })),
});

describe('Error List badge', () => {
    const files = new Map([['/repo/a/x.cs', errors('/repo/a/x.cs', 2)], ['/repo/b/y.cs', errors('/repo/b/y.cs', 3)]]);
    const view = { badge: undefined as { value: number } | undefined, webview: { options: {}, html: '', onDidReceiveMessage: () => ({ dispose: () => undefined }), postMessage: async () => true } };
    let provider: ErrorListViewProvider;

    beforeEach(() => {
        for (const key of Object.keys(settings)) { delete settings[key]; }
        provider = new ErrorListViewProvider({} as never, { files, onDidChange: () => ({ dispose: () => undefined }) } as never);
        provider.resolveWebviewView(view as never);
    });

    test('counts the errors of the whole solution without a scope', () => {
        expect(view.badge?.value).toBe(5);
    });

    test('counts only the errors of the scope the list is narrowed to', async () => {
        await provider.showScope('b', { prefixes: ['/repo/b/'], files: [] });
        expect(view.badge?.value).toBe(3);
        await provider.showScope('c', { prefixes: ['/repo/c/'], files: [] });
        // value 0, not undefined: VS Code 1.106 (the oldest the extension supports) keeps the last number when the badge is set to undefined
        expect(view.badge?.value).toBe(0);
    });

    test('narrowed to the warnings of a node (the hint\'s "2 warnings" link, #93) the list counts no errors', async () => {
        await provider.showScope('b', { prefixes: ['/repo/b/'], files: [] }, 'warning');
        expect(view.badge?.value).toBe(0);
        await provider.showScope('b', { prefixes: ['/repo/b/'], files: [] }, 'error');
        expect(view.badge?.value).toBe(3);
    });

    test('shows no count while the errors are toggled off (the list hides them)', () => {
        settings['shinobi.diagnostics.showErrors'] = false;
        provider.refresh();
        expect(view.badge?.value).toBe(0);
    });
});

describe('Error List context menu and links (issues #137, #138)', () => {
    const file = '/repo/a/x.cs';
    const diagnostics = (codeUrl?: string) => new Map([[file, {
        uri: { fsPath: file },
        diagnostics: [{ severity: 'error', message: 'broken', code: 'CS0029', ...(codeUrl ? { codeUrl } : {}), range: { start: { line: 4, character: 2 } } }],
    }]]);
    let handle: (request: unknown) => Promise<void>;
    let posted: unknown[];

    const setUp = (codeUrl?: string) => {
        posted = [];
        clipboard.length = 0;
        opened.length = 0;
        shown.length = 0;
        const view = {
            badge: undefined, webview: {
                options: {}, html: '',
                onDidReceiveMessage: (listener: (request: unknown) => Promise<void>) => { handle = listener; return { dispose: () => undefined }; },
                postMessage: async (message: unknown) => { posted.push(message); return true; },
            },
        };
        const provider = new ErrorListViewProvider({} as never, { files: diagnostics(codeUrl), onDidChange: () => ({ dispose: () => undefined }) } as never);
        provider.resolveWebviewView(view as never);
        provider.refresh();
        const rows = (posted.find((m: any) => m.type === 'rows') as { rows: { id: string }[] }).rows;
        return { provider, rowId: rows[0].id };
    };

    test('Copy asks the webview for the text (its selection or the row), and the text it sends goes onto the clipboard', async () => {
        const { provider, rowId } = setUp();
        provider.copy({ errorListRowId: rowId });
        expect(posted[posted.length - 1]).toEqual({ type: 'copy', rowId });
        provider.copy();
        expect(posted[posted.length - 1]).toEqual({ type: 'copy' });
        await handle({ type: 'copyText', text: 'Severity\tCode\nError\tCS0029' });
        expect(clipboard).toEqual(['Severity\tCode\nError\tCS0029']);
    });

    test('Show Error Help opens the help link of the row, known to the extension (not taken from the page)', async () => {
        const { provider, rowId } = setUp('https://learn.microsoft.com/cs0029');
        await provider.showErrorHelp({ errorListRowId: rowId });
        expect(opened).toEqual(['https://learn.microsoft.com/cs0029']);
        await provider.showErrorHelp({ errorListRowId: 'no such row' });
        await provider.showErrorHelp();
        expect(opened).toHaveLength(1);
    });

    test('Show Error Help opens only http and https links', async () => {
        const { provider, rowId } = setUp('command:workbench.action.terminal.new');
        await provider.showErrorHelp({ errorListRowId: rowId });
        expect(opened).toEqual([]);
    });

    test('Go To Location opens the file of the row at its line and column', async () => {
        const { provider, rowId } = setUp();
        await provider.goToLocation({ errorListRowId: rowId });
        expect(shown).toEqual([{ file, line: 4, character: 2 }]);
        await provider.goToLocation({ errorListRowId: 'gone' });
        expect(shown).toHaveLength(1);
    });

    test('a link of the page opens in the browser only for http and https', async () => {
        setUp();
        await handle({ type: 'openUrl', url: 'https://example.com/help' });
        await handle({ type: 'openUrl', url: 'HTTP://example.com/upper' });
        await handle({ type: 'openUrl', url: 'javascript:alert(1)' });
        await handle({ type: 'openUrl', url: 'file:///etc/passwd' });
        await handle({ type: 'openUrl', url: 'command:shinobi.errorList.show' });
        expect(opened).toEqual(['https://example.com/help', 'HTTP://example.com/upper']);
    });
});

describe('Error List narrowed to a node and a severity (#93)', () => {
    const file = '/repo/a/x.cs';
    const at = (severity: string, line: number) => ({ severity, message: severity, range: { start: { line, character: 0 } } });
    const files = new Map([[file, { uri: { fsPath: file }, diagnostics: [at('error', 1), at('warning', 2), at('warning', 3), at('info', 4)] }]]);

    test('lists only that severity of the node, counts it in the toolbar, and says which severity the chip narrows to; clearing the chip shows all', async () => {
        const posted: any[] = [];
        let handle: (request: unknown) => Promise<void> = async () => undefined;
        const view = {
            badge: undefined, webview: {
                options: {}, html: '',
                onDidReceiveMessage: (listener: (request: unknown) => Promise<void>) => { handle = listener; return { dispose: () => undefined }; },
                postMessage: async (message: unknown) => { posted.push(message); return true; },
            },
        };
        const provider = new ErrorListViewProvider({} as never, { files, onDidChange: () => ({ dispose: () => undefined }) } as never);
        provider.resolveWebviewView(view as never);
        await provider.showScope('a', { prefixes: ['/repo/a/'], files: [] }, 'warning');
        const narrowed = posted[posted.length - 1];
        expect(narrowed.rows.map((row: { line: number }) => row.line)).toEqual([3, 4]);
        expect(narrowed.summary).toEqual({ errors: 0, warnings: 2, infos: 0 });
        expect(narrowed).toMatchObject({ scope: 'a', scopeSeverity: 'warning' });
        await provider.showScope('a', { prefixes: ['/repo/a/'], files: [] });
        expect(posted[posted.length - 1].rows).toHaveLength(4);
        expect(posted[posted.length - 1].scopeSeverity).toBeUndefined();
        await provider.showScope('a', { prefixes: ['/repo/a/'], files: [] }, 'info');
        await handle({ type: 'clearScope' });
        expect(posted[posted.length - 1].rows).toHaveLength(4);
        expect(posted[posted.length - 1].scope).toBeUndefined();
    });
});
