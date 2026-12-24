// The preview's colours come from the colour theme the user has active, read from the theme extension's files
const mockSettings: Record<string, Record<string, unknown>> = {};
const mockExtensions: { extensionPath: string; packageJSON?: unknown }[] = [];

vi.mock('vscode', () => ({
    workspace: {
        getConfiguration: (section: string) => ({
            get: (key: string) => mockSettings[section]?.[key],
        }),
    },
    extensions: {
        get all() { return mockExtensions; },
    },
}), { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activeSyntaxPalette } from '../../../../services/refactoring/themeColors';

describe('colours of the active colour theme', () => {
    let dir: string;

    const write = (relative: string, content: unknown) => {
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    };

    const installTheme = (themes: { id?: string; label?: string; path: string }[]) =>
        mockExtensions.push({ extensionPath: dir, packageJSON: { contributes: { themes } } });

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-themecolors-'));
        for (const key of Object.keys(mockSettings)) { delete mockSettings[key]; }
        mockExtensions.length = 0;
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('gives no colours when no colour theme is set', () => {
        expect(activeSyntaxPalette()).toBeUndefined();
    });

    it('gives no colours when no installed extension provides the theme', () => {
        mockSettings.workbench = { colorTheme: 'Missing Theme' };
        mockExtensions.push({ extensionPath: dir }, { extensionPath: dir, packageJSON: { contributes: {} } });
        installTheme([{ id: 'Other', path: 'other.json' }]);
        expect(activeSyntaxPalette()).toBeUndefined();
    });

    it('reads the colours of the theme found by its id, with comments in the file', () => {
        mockSettings.workbench = { colorTheme: 'My Dark' };
        installTheme([{ id: 'My Dark', path: 'themes/dark.json' }]);
        write('themes/dark.json', `{
            // a comment, as theme files have
            "tokenColors": [
                { "scope": "keyword", "settings": { "foreground": "#0000ff" } },
                { "scope": "entity.name.type", "settings": { "foreground": "#00ffff" } },
            ],
            "semanticTokenColors": { "method": "#ffff00" }
        }`);
        expect(activeSyntaxPalette()).toEqual({ keyword: '#0000ff', interface: '#00ffff', class: '#00ffff', method: '#ffff00' });
    });

    it('finds a default theme by the name settings had before VS Code renamed it ("Default Light Modern" is now "Light Modern")', () => {
        mockSettings.workbench = { colorTheme: 'Default Light Modern' };
        installTheme([{ id: 'Light Modern', label: '%lightModernThemeLabel%', path: 'themes/light_modern.json' }]);
        write('themes/light_modern.json', { tokenColors: [{ scope: 'entity.name.type', settings: { foreground: '#267f99' } }] });
        expect(activeSyntaxPalette()).toEqual({ interface: '#267f99', class: '#267f99' });
    });

    it('finds the theme by its label too', () => {
        mockSettings.workbench = { colorTheme: 'Pretty Label' };
        installTheme([{ label: 'Pretty Label', path: 'theme.json' }]);
        write('theme.json', { tokenColors: [{ scope: 'variable.parameter', settings: { foreground: '#123456' } }] });
        expect(activeSyntaxPalette()).toEqual({ parameter: '#123456' });
    });

    it('takes the included base theme, the including theme winning', () => {
        mockSettings.workbench = { colorTheme: 'Child' };
        installTheme([{ id: 'Child', path: 'themes/child.json' }]);
        write('themes/base.json', {
            tokenColors: [
                { scope: 'keyword', settings: { foreground: '#base01' } },
                { scope: 'entity.name.function', settings: { foreground: '#base02' } },
            ],
            semanticTokenColors: { class: '#base03', property: '#base04' },
        });
        write('themes/child.json', {
            include: './base.json',
            tokenColors: [{ scope: 'keyword', settings: { foreground: '#child1' } }],
            semanticTokenColors: { class: '#child2' },
        });
        expect(activeSyntaxPalette()).toEqual({ keyword: '#child1', method: '#base02', class: '#child2', property: '#base04' });
    });

    it('does not loop on themes that include each other', () => {
        mockSettings.workbench = { colorTheme: 'A' };
        installTheme([{ id: 'A', path: 'a.json' }]);
        write('a.json', { include: './b.json', tokenColors: [{ scope: 'keyword', settings: { foreground: '#aaaaaa' } }] });
        write('b.json', { include: './a.json', tokenColors: [{ scope: 'variable.parameter', settings: { foreground: '#bbbbbb' } }] });
        expect(activeSyntaxPalette()).toEqual({ keyword: '#aaaaaa', parameter: '#bbbbbb' });
    });

    it('ignores an included theme file that does not exist', () => {
        mockSettings.workbench = { colorTheme: 'A' };
        installTheme([{ id: 'A', path: 'a.json' }]);
        write('a.json', { include: './gone.json', tokenColors: [{ scope: 'keyword', settings: { foreground: '#aaaaaa' } }] });
        expect(activeSyntaxPalette()).toEqual({ keyword: '#aaaaaa' });
    });

    it("puts the user's token colour customizations on top, the theme-specific ones last", () => {
        mockSettings.workbench = { colorTheme: 'Mine' };
        mockSettings.editor = {
            tokenColorCustomizations: {
                textMateRules: [{ scope: 'keyword', settings: { foreground: '#user01' } }],
                '[Mine]': { textMateRules: [{ scope: 'entity.name.function', settings: { foreground: '#user02' } }] },
                '[Someone Else]': { textMateRules: [{ scope: 'variable', settings: { foreground: '#nope00' } }] },
            },
        };
        installTheme([{ id: 'Mine', path: 'mine.json' }]);
        write('mine.json', { tokenColors: [
            { scope: 'keyword', settings: { foreground: '#theme1' } },
            { scope: 'entity.name.function', settings: { foreground: '#theme2' } },
        ] });
        expect(activeSyntaxPalette()).toEqual({ keyword: '#user01', method: '#user02' });
    });

    it('gives no colours when the theme colours none of the kinds the preview shows', () => {
        mockSettings.workbench = { colorTheme: 'Bare' };
        installTheme([{ id: 'Bare', path: 'bare.json' }]);
        write('bare.json', { colors: { 'editor.background': '#000000' } });
        expect(activeSyntaxPalette()).toBeUndefined();
    });

    it('gives no colours when the theme file is missing or not JSON', () => {
        mockSettings.workbench = { colorTheme: 'Broken' };
        installTheme([{ id: 'Broken', path: 'broken.json' }]);
        expect(activeSyntaxPalette()).toBeUndefined();
        write('broken.json', 'not json at all');
        expect(activeSyntaxPalette()).toBeUndefined();
    });

    it('gives no colours when reading the settings fails', () => {
        mockSettings.workbench = { colorTheme: 'X' };
        Object.defineProperty(mockSettings, 'editor', { get() { throw new Error('boom'); }, configurable: true });
        installTheme([{ id: 'X', path: 'x.json' }]);
        write('x.json', { tokenColors: [{ scope: 'keyword', settings: { foreground: '#aaaaaa' } }] });
        try {
            expect(activeSyntaxPalette()).toBeUndefined();
        } finally {
            delete mockSettings.editor;
        }
    });
});
