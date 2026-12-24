// The built-in icons are visible in every theme: their colours come from variables with a dark and a light value, each with at least
// 3:1 contrast (WCAG's minimum for icons) to the side bar of VS Code's dark and light themes (#56)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { act, render } from '@testing-library/react';
import { ICON_COLORS, iconColorCss } from '../../../../webview/solution-view/iconColors';
import { SolutionTree } from '../../../../webview/solution-view/components/SolutionTree';

function contrast(a: string, b: string): number {
    const luminance = (hex: string) => {
        const [r, g, bl] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
            .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

// The side bars: Dark Modern, Dark+, High Contrast; Light Modern, Light+, Light High Contrast
const DARK = ['#181818', '#1e1e1e', '#252526', '#000000'];
const LIGHT = ['#f8f8f8', '#f3f3f3', '#ffffff'];

describe('Solution Explorer icon colours (#56)', () => {
    // Fake timers: the tree's 100 ms debounces after mounting run by moving the clock, not by waiting for them
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    it.each(Object.entries(ICON_COLORS))('%s has at least 3:1 contrast in dark and in light themes', (_name, { dark, light }) => {
        const faint = [
            ...DARK.map(background => [dark, background, contrast(dark, background)] as const),
            ...LIGHT.map(background => [light, background, contrast(light, background)] as const),
        ].filter(([, , ratio]) => ratio < 3);
        expect(faint).toEqual([]);
    });

    it('the light values apply to the light and the light high contrast themes', () => {
        const css = iconColorCss();
        expect(css).toMatch(/body\.vscode-light,\s*body\.vscode-high-contrast-light\s*\{/);
        for (const [name, { dark, light }] of Object.entries(ICON_COLORS)) {
            expect(css).toContain(`--shinobi-icon-${name}: ${dark};`);
            expect(css).toContain(`--shinobi-icon-${name}: ${light};`);
        }
    });

    it('every built-in icon of the tree takes its colour from those variables', async () => {
        const file = (name: string) => ({ nodeId: `f-${name}`, type: 'file', name, hasChildren: false });
        const project = (name: string, extra: object = {}) => ({ nodeId: `p-${name}`, type: 'project', name, fileName: name, hasChildren: false, ...extra });
        const projects = [{
            nodeId: 's', type: 'solution', name: 'Shop', fileName: 'Shop.slnx', expanded: true, hasChildren: true,
            children: [
                { nodeId: 'sf', type: 'solutionFolder', name: 'src', hasChildren: false },
                project('App.csproj'), project('Lib.vbproj'), project('Fs.fsproj'), project('Web.esproj', { projectKind: 'javascript' }),
                project('Db.sqlproj', { projectKind: 'sql' }), project('Build.proj', { projectKind: 'msbuild' }),
                {
                    nodeId: 'p', type: 'project', name: 'Core', fileName: 'Core.csproj', expanded: true, hasChildren: true,
                    children: [
                        { nodeId: 'd', type: 'dependencies', name: 'Dependencies', expanded: true, hasChildren: true, children: [
                            { nodeId: 'dc', type: 'dependencyCategory', name: 'Analyzers', hasChildren: false },
                            { nodeId: 'an', type: 'analyzer', name: 'Roslyn', hasChildren: false },
                            { nodeId: 'gen', type: 'sourceGenerator', name: 'Gen', hasChildren: false },
                            { nodeId: 'fw', type: 'frameworkReference', name: 'Microsoft.NETCore.App', hasChildren: false },
                        ] },
                        { nodeId: 'cs', type: 'connectedServices', name: 'Connected Services', hasChildren: false },
                        { nodeId: 'gr', type: 'grpcReference', name: 'greet.proto', hasChildren: false },
                        { nodeId: 'props', type: 'folder', name: 'Properties', hasChildren: false },
                        { nodeId: 'fo', type: 'folder', name: 'Orders', hasChildren: false },
                        ...['Order.cs', 'Module.vb', 'Lib.fs', 'app.ts', 'site.js', 'appsettings.json', 'data.json', 'Index.cshtml', 'Other.sln', 'readme.md', 'schema.sql'].map(file),
                    ],
                },
            ],
        }] as any;
        const { container } = render(<SolutionTree projects={projects} onProjectAction={() => { }} onExpandNode={() => { }} onCollapseNode={() => { }} markers={{} as any} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(100); });

        const colours = [...container.querySelectorAll<HTMLElement>('.node-icon > .codicon')].map(icon => icon.style.color);
        expect(colours.length).toBeGreaterThan(25);
        const names = Object.keys(ICON_COLORS);
        for (const colour of colours) {
            expect(colour).toMatch(/^var\(--shinobi-icon-([a-z]+)\)$/);
            expect(names).toContain(/^var\(--shinobi-icon-([a-z]+)\)$/.exec(colour)![1]);
        }
    });

    it('the Solution Explorer page defines those variables (without them every icon takes the inherited colour)', async () => {
        (global as any).acquireVsCodeApi ??= () => ({ postMessage: () => undefined });
        const { App } = (await import('../../../../webview/solution-view/App'));
        const { container, unmount } = render(<App />);
        act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'solutionData', payload: { projects: [] } } })); });
        expect([...container.querySelectorAll('style')].map(style => style.textContent).join('\n')).toContain(iconColorCss());
        unmount();
    });
});
