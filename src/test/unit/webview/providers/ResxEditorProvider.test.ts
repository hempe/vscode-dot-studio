const mockListeners: { onDidDelete?: () => void } = {};

jest.mock('vscode', () => {
    const disposable = { dispose: () => undefined };
    const event = () => disposable;
    class RelativePattern {
        constructor(public base: string, public pattern: string) {}
    }
    return {
        RelativePattern,
        Uri: { joinPath: () => ({}), file: (fsPath: string) => ({ fsPath, path: fsPath }) },
        l10n: { t: (message: string) => message },
        env: { language: 'en' },
        workspace: {
            createFileSystemWatcher: () => ({
                dispose: () => undefined,
                onDidCreate: event,
                onDidDelete: (listener: () => void) => { mockListeners.onDidDelete = listener; return disposable; },
            }),
            onDidChangeTextDocument: event,
            onDidSaveTextDocument: event,
        },
    };
}, { virtual: true });

jest.mock('../../../../webview/providers/views/TemplateWizardWebview', () => ({ TemplateWizardWebview: { getHtmlForWebview: () => '' } }));

import * as path from 'path';
import * as os from 'os';
import { ResxEditorProvider } from '../../../../webview/providers/ResxEditorProvider';

const resx = '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <data name="Hello" xml:space="preserve">\n    <value>Hello</value>\n  </data>\n</root>\n';

describe('ResxEditorProvider refresh', () => {
    it('still posts its state when the folder is gone (no unhandled rejection from reading the folder)', async () => {
        jest.useFakeTimers();
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const file = path.join(os.tmpdir(), 'resx-folder-that-does-not-exist', 'Strings.resx');
            const uri = { fsPath: file, scheme: 'file', toString: () => `file://${file}` };
            const document = { uri, getText: () => resx, isDirty: false };
            const postMessage = jest.fn(async () => true);
            const panel = {
                webview: { options: {}, html: '', postMessage, onDidReceiveMessage: () => ({ dispose: () => undefined }), asWebviewUri: () => ({}) },
                onDidDispose: () => ({ dispose: () => undefined }),
            };
            new ResxEditorProvider({} as never).resolveCustomTextEditor(document as never, panel as never);

            mockListeners.onDidDelete?.();
            jest.advanceTimersByTime(100);
            jest.useRealTimers();
            await new Promise(resolve => setTimeout(resolve, 20));

            expect(unhandled).not.toHaveBeenCalled();
            expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'state', state: expect.objectContaining({ designer: undefined }) }));
        } finally {
            process.off('unhandledRejection', unhandled);
            jest.useRealTimers();
        }
    });
});
