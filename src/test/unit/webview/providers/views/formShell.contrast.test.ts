import { describe, expect, it, vi } from "vitest";
// The form tabs (wizard shell: Add New Project/Item, scaffolding, Publish, ...) show a field's problem text and the error box
// with at least 4.5:1 contrast (WCAG AA) in VS Code's default themes (#110: errorForeground on white is 3.35:1 in Light Modern)

function contrast(a: string, b: string): number {
    const luminance = (hex: string) => {
        const [r, g, bl] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
            .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

// The colours VS Code defines in Default Light Modern and Default Dark Modern (a colour a theme leaves unset, such as
// inputValidation.errorForeground, has no variable: the fallback applies)
const THEMES: Record<string, Record<string, string>> = {
    'Light Modern': {
        '--vscode-foreground': '#3b3b3b', '--vscode-editor-background': '#ffffff', '--vscode-errorForeground': '#f85149',
        '--vscode-inputValidation-errorBackground': '#f2dede', '--vscode-inputValidation-errorBorder': '#be1100',
    },
    'Dark Modern': {
        '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-errorForeground': '#f85149',
        '--vscode-inputValidation-errorBackground': '#5a1d1d', '--vscode-inputValidation-errorBorder': '#be1100',
    },
};

function resolve(value: string, theme: Record<string, string>): string | undefined {
    const match = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(value.trim());
    if (!match) {
        return value.trim();
    }
    return theme[match[1]] ?? (match[2] ? resolve(match[2], theme) : undefined);
}

async function page(): Promise<string> {
    let result = '';
    vi.resetModules();
    vi.doMock('vscode', () => ({ Uri: { joinPath: (_base: unknown, ...parts: string[]) => parts.join('/') }, l10n: { t: (m: string) => m }, env: { language: 'en' } }));
    const { PanelWebview } = (await import('../../../../../webview/providers/views/PanelWebview'));
    result = PanelWebview.getHtmlForWebview({} as never, { asWebviewUri: (uri: string) => `res:${uri}`, cspSource: 'c' } as never, 'T') as string;
    return result.replace(/\/\*[\s\S]*?\*\//g, '');
}

function declarations(css: string, selector: string): Record<string, string> {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
    const body = new RegExp(`(?:^|[\\s}])${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
    expect(body).toBeDefined();
    return Object.fromEntries(body!.split(';').map(d => d.split(/:(.*)/s).map(s => s.trim())).filter(([name]) => name).map(([name, value]) => [name, value]));
}

describe('problem and error texts of the form tabs (#110)', () => {
    let css = '';
    beforeAll(async () => { css = await page(); });
    const cases = Object.keys(THEMES).flatMap(theme => ['.field .problem', '.error'].map(selector => [selector, theme] as const));

    it.each(cases)('%s has at least 4.5:1 contrast in %s', (selector, themeName) => {
        const theme = THEMES[themeName];
        const rule = declarations(css, selector);
        const color = resolve(rule.color ?? 'var(--vscode-foreground)', theme);
        const background = resolve(rule.background ?? rule['background-color'] ?? 'var(--vscode-editor-background)', theme);
        expect(color).toBeDefined();
        expect(background).toBeDefined();
        expect(contrast(color!, background!)).toBeGreaterThanOrEqual(4.5);
    });
});
