// form-action and base-uri do not fall back to default-src: every HTML shell has to name them (review A3-7)
import * as fs from 'fs';
import * as path from 'path';

const root = path.resolve(__dirname, '../../..');
const shells = [
    'webview/providers/views/NuGetWebview.ts',
    'webview/providers/views/SolutionWebview.ts',
    'webview/providers/views/TemplateWizardWebview.ts',
    'webview/providers/views/ErrorListWebview.ts',
];

describe('Content-Security-Policy of the webviews', () => {
    it.each(shells)('%s forbids form submissions and <base>', file => {
        const policy = /Content-Security-Policy" content="([^"]*)"/.exec(fs.readFileSync(path.join(root, file), 'utf8'))?.[1];
        expect(policy).toBeDefined();
        expect(policy).toContain("form-action 'none'");
        expect(policy).toContain("base-uri 'none'");
        expect(policy).toContain("default-src 'none'");
        expect(policy).not.toContain('unsafe-eval');
    });
});

describe('Content-Security-Policy of the NuGet manager', () => {
    it('fetches READMEs from nuget.org and, for a package of a local folder source, the data: URL the host reads from the package; nothing else', () => {
        const policy = /Content-Security-Policy" content="([^"]*)"/.exec(fs.readFileSync(path.join(root, shells[0]), 'utf8'))?.[1] ?? '';
        expect(/connect-src ([^;]*)/.exec(policy)?.[1].trim()).toBe('https://api.nuget.org data:');
        // a package icon of a folder source is a data: URL too
        expect(/img-src ([^;]*)/.exec(policy)?.[1]).toContain('data:');
    });
});

describe('nonce of the webview shells', () => {
    it('is random per page and long enough to be unguessable', () => {
        const { getNonce } = require('../../../webview/providers/views/nonce');
        const nonces = new Set(Array.from({ length: 50 }, () => getNonce()));
        expect(nonces.size).toBe(50);
        for (const nonce of nonces) {
            expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
        }
    });
});

describe('layout of the Solution Explorer shell', () => {
    it('gives the React root the height of the view, so the explorer fills it and a toolbar menu is not cut off', () => {
        jest.isolateModules(() => {
            jest.doMock('vscode', () => ({ Uri: { joinPath: () => ({}) } }), { virtual: true });
            const { SolutionWebView } = require('../../../webview/providers/views/SolutionWebview');
            const html = SolutionWebView.getHtmlForWebview({}, { asWebviewUri: () => 'x', cspSource: 'c' }) as string;
            expect(html).toMatch(/#root\s*\{[^}]*height:\s*100%/);
        });
    });
});

describe('colours of the NuGet manager and .NET Tools shell', () => {
    it.each(['packages', 'tools'])('the %s page takes text, background and font from the theme, not the browser defaults', view => {
        jest.isolateModules(() => {
            jest.doMock('vscode', () => ({ Uri: { joinPath: () => ({}) }, l10n: { t: (m: string) => m }, env: { language: 'en' } }), { virtual: true });
            const { NuGetWebview } = require('../../../webview/providers/views/NuGetWebview');
            const html = NuGetWebview.getHtmlForWebview({}, { asWebviewUri: () => 'x', cspSource: 'c' }, false, view) as string;
            const body = /\bbody\s*\{([^}]*)\}/.exec(html)?.[1] ?? '';
            expect(body).toMatch(/(^|[;\s])color:\s*var\(--vscode-foreground, var\(--vscode-editor-foreground\)\)/);
            expect(body).toMatch(/background-color:\s*var\(--vscode-editor-background\)/);
            expect(body).toMatch(/font-family:\s*var\(--vscode-font-family\)/);
            // vscrui's tabs and the plain buttons and inputs take the page's colour
            expect(html).toMatch(/button,\s*input,\s*select,\s*textarea\s*\{[^}]*color:\s*inherit/);
            // vscrui's Panels colours everything in it with the badge's text colour (black in themes with a light badge, such as
            // Fili.VSCode2026 Dark): the page's colour instead, with a rule that wins over the class styled-components adds later
            expect(html).toMatch(/body \.vscrui-panels\s*\{[^}]*color:\s*var\(--vscode-foreground, var\(--vscode-editor-foreground\)\)/);
        });
    });
});

describe('hover of the Solution Explorer toolbar', () => {
    it('has hover rules for its buttons in the shell and for the menu items in the menu component', () => {
        jest.isolateModules(() => {
            jest.doMock('vscode', () => ({ Uri: { joinPath: () => ({}) } }), { virtual: true });
            const { SolutionWebView } = require('../../../webview/providers/views/SolutionWebview');
            const html = SolutionWebView.getHtmlForWebview({}, { asWebviewUri: () => 'x', cspSource: 'c' }) as string;
            expect(html).toMatch(/\.toolbar-button:hover\s*\{[^}]*toolbar-hoverBackground/);
        });
        const source = fs.readFileSync(path.join(root, 'webview/shared/MenuButton.tsx'), 'utf8');
        expect(source).toMatch(/\.shinobi-menu-item:hover[^{]*\{[^}]*list-hoverBackground/);
    });
});

describe('the form shell (template wizards, scaffolding, Publish)', () => {
    const html = (bundle?: string, codicons?: boolean) => {
        let result = '';
        jest.isolateModules(() => {
            jest.doMock('vscode', () => ({ Uri: { joinPath: (_base: unknown, ...parts: string[]) => parts.join('/') }, l10n: { t: (m: string) => m }, env: { language: 'en' } }), { virtual: true });
            const { TemplateWizardWebview } = require('../../../webview/providers/views/TemplateWizardWebview');
            result = TemplateWizardWebview.getHtmlForWebview({}, { asWebviewUri: (uri: string) => `res:${uri}`, cspSource: 'c' }, 'T', bundle, codicons) as string;
        });
        return result;
    };

    it('takes text, background and font from the theme, not the browser defaults', () => {
        const page = html();
        const body = /\bbody\s*\{([^}]*)\}/.exec(page)?.[1] ?? '';
        expect(body).toMatch(/(^|[;\s])color:\s*var\(--vscode-foreground\)/);
        expect(body).toMatch(/background-color:\s*var\(--vscode-editor-background\)/);
        expect(body).toMatch(/font-family:\s*var\(--vscode-font-family\)/);
        expect(page).toMatch(/button,\s*input,\s*select,\s*textarea\s*\{[^}]*color:\s*inherit/);
    });

    it('loads the codicons only for a view that asks (the scaffolding wizard\'s icons)', () => {
        expect(html('scaffold-wizard', true)).toContain('res:out/webview/codicons/codicon.css');
        expect(html()).not.toContain('codicon.css');
    });
});
