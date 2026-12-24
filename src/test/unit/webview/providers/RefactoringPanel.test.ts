const themeListeners: Array<() => void> = [];
const posted: unknown[] = [];
let receive: (message: unknown) => void = () => undefined;
let disposeListener: () => void = () => undefined;

vi.mock('vscode', () => ({
    Uri: { joinPath: (...parts: unknown[]) => parts.join('/') },
    ViewColumn: { Active: -1 },
    window: {
        onDidChangeActiveColorTheme: (listener: () => void) => {
            themeListeners.push(listener);
            return { dispose: () => themeListeners.splice(themeListeners.indexOf(listener), 1) };
        },
        createWebviewPanel: () => ({
            webview: {
                html: '',
                postMessage: (message: unknown) => { posted.push(message); return Promise.resolve(true); },
                onDidReceiveMessage: (listener: (message: unknown) => void) => { receive = listener; return { dispose: () => undefined }; },
            },
            onDidDispose: (listener: () => void) => { disposeListener = listener; },
            dispose: () => disposeListener(),
        }),
    },
}), { virtual: true });

let palette = { keyword: '#569cd6' };
vi.mock('../../../../services/refactoring/themeColors', () => ({ activeSyntaxPalette: () => palette }));
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '<html></html>' } }));

import { describe, expect, it, vi } from "vitest";

import { RefactoringPanel } from '../../../../webview/providers/RefactoringPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: 'ext' } as never;

describe('RefactoringPanel: the colour theme changes while the form is open', () => {
    it('sends the new theme\'s code colours, and stops listening when the form closes', async () => {
        const choice = RefactoringPanel.pick(ctx, 'Extract Interface', { kind: 'extractInterface' } as any);
        receive({ type: 'ready' });
        expect(posted[0]).toMatchObject({ type: 'form', palette: { keyword: '#569cd6' } });

        palette = { keyword: '#0000ff' };
        themeListeners.forEach(listener => listener());
        expect(posted[1]).toEqual({ type: 'palette', palette: { keyword: '#0000ff' } });

        receive({ type: 'cancel' });
        await expect(choice).resolves.toBeUndefined();
        expect(themeListeners).toHaveLength(0);
    });
});
