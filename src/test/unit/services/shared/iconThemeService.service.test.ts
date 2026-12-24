// The Solution Explorer follows the user's file icon theme: it reads it from the theme extension and reloads it on changes
type Listener<T> = (value: T) => void;

const mockSettings: Record<string, unknown> = {};
const mockExtensions: { extensionPath: string; extensionUri: unknown; packageJSON?: unknown }[] = [];
const mockListeners = vi.hoisted((): {
    configuration: Listener<{ affectsConfiguration(section: string): boolean }>[];
    colorTheme: Listener<void>[];
    extensions: Listener<void>[];
} => ({ configuration: [], colorTheme: [], extensions: [] }));
const mockWindow = { activeColorTheme: { kind: 2 } };

vi.mock('vscode', () => {
    class EventEmitter<T> {
        private listeners: Listener<T>[] = [];
        event = (listener: Listener<T>) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value: T) { this.listeners.forEach(l => l(value)); }
        dispose() { this.listeners = []; }
    }
    const subscribe = <T>(list: Listener<T>[]) => (listener: Listener<T>) => {
        list.push(listener);
        return { dispose: () => list.splice(list.indexOf(listener), 1) };
    };
    return {
        EventEmitter,
        ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
        Uri: { file: (fsPath: string) => ({ fsPath, toString: () => `file://${fsPath}` }) },
        workspace: {
            getConfiguration: () => ({ get: (key: string) => mockSettings[key] }),
            onDidChangeConfiguration: subscribe(mockListeners.configuration),
        },
        window: {
            get activeColorTheme() { return mockWindow.activeColorTheme; },
            onDidChangeActiveColorTheme: subscribe(mockListeners.colorTheme),
        },
        extensions: {
            get all() { return mockExtensions; },
            onDidChange: subscribe(mockListeners.extensions),
        },
    };
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { IconThemeService } from '../../../../services/shared/iconThemeService';

const webview = { asWebviewUri: (uri: { fsPath: string }) => ({ toString: () => `webview:${uri.fsPath}` }) };
const payloadOf = (service: IconThemeService) => service.payloadFor(webview as never);

describe('IconThemeService', () => {
    let dir: string;
    let service: IconThemeService | undefined;

    const installIconTheme = (id: string, file: string, theme: unknown, languages: unknown[] = []) => {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), typeof theme === 'string' ? theme : JSON.stringify(theme));
        mockExtensions.push({
            extensionPath: dir,
            extensionUri: { fsPath: dir },
            packageJSON: { contributes: { iconThemes: [{ id, path: file }], languages } },
        });
    };

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-icontheme-'));
        for (const key of Object.keys(mockSettings)) { delete mockSettings[key]; }
        mockExtensions.length = 0;
        mockListeners.configuration.length = 0;
        mockListeners.colorTheme.length = 0;
        mockListeners.extensions.length = 0;
        mockWindow.activeColorTheme = { kind: 2 };
    });

    afterEach(() => {
        service?.dispose();
        service = undefined;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('has no icons when the user has no file icon theme', () => {
        service = new IconThemeService();
        expect(payloadOf(service)).toBeNull();
        expect(service.themeRoot).toBeUndefined();
    });

    it('has no icons when no installed extension provides the chosen theme', () => {
        mockSettings.iconTheme = 'missing';
        mockExtensions.push({ extensionPath: dir, extensionUri: {} }, { extensionPath: dir, extensionUri: {}, packageJSON: { contributes: {} } });
        installIconTheme('other', 'other.json', { file: '_x' });
        service = new IconThemeService();
        expect(payloadOf(service)).toBeNull();
    });

    it("reads the chosen theme from its extension and lets the webview load the extension's files", () => {
        mockSettings.iconTheme = 'my-icons';
        installIconTheme('my-icons', 'icons/theme.json', `{
            // icon themes may have comments
            "iconDefinitions": { "_file": { "iconPath": "./file.svg" } },
            "file": "_file",
            "languageIds": { "csharp": "_file" }
        }`, [{ id: 'csharp', extensions: ['.cs'] }]);
        service = new IconThemeService();
        expect(service.themeRoot).toEqual({ fsPath: dir });
        const payload = payloadOf(service);
        expect(payload?.file).toBe('_file');
        expect(payload?.icons._file).toEqual({ svg: `webview:${path.join(dir, 'icons', 'file.svg')}` });
        expect(payload?.languageFileExtensions).toEqual({ cs: '_file' });
    });

    it.each([
        [1, '_light'],
        [2, '_dark'],
        [3, '_hc'],
        [4, '_hc'],
    ])('uses the associations of the colour theme kind (kind %s gives %s)', (kind, expected) => {
        mockSettings.iconTheme = 'kinds';
        installIconTheme('kinds', 'kinds.json', { file: '_dark', light: { file: '_light' }, highContrast: { file: '_hc' } });
        mockWindow.activeColorTheme = { kind };
        service = new IconThemeService();
        expect(payloadOf(service)?.file).toBe(expected);
    });

    it('has no icons when the theme file cannot be read', () => {
        mockSettings.iconTheme = 'broken';
        mockExtensions.push({ extensionPath: dir, extensionUri: {}, packageJSON: { contributes: { iconThemes: [{ id: 'broken', path: 'gone.json' }] } } });
        service = new IconThemeService();
        expect(payloadOf(service)).toBeNull();
    });

    it('reloads and tells the view when the user picks another icon theme', () => {
        installIconTheme('first', 'first.json', { file: '_first' });
        installIconTheme('second', 'second.json', { file: '_second' });
        mockSettings.iconTheme = 'first';
        service = new IconThemeService();
        const changed = vi.fn();
        service.onDidChange(changed);

        mockSettings.iconTheme = 'second';
        mockListeners.configuration.forEach(l => l({ affectsConfiguration: s => s === 'workbench.iconTheme' }));
        expect(changed).toHaveBeenCalledTimes(1);
        expect(payloadOf(service)?.file).toBe('_second');
    });

    it('ignores changes to other settings', () => {
        installIconTheme('first', 'first.json', { file: '_first' });
        mockSettings.iconTheme = 'first';
        service = new IconThemeService();
        const changed = vi.fn();
        service.onDidChange(changed);
        mockListeners.configuration.forEach(l => l({ affectsConfiguration: () => false }));
        expect(changed).not.toHaveBeenCalled();
    });

    it('tells the view when the colour theme changes so it can switch to the light or dark icons', () => {
        service = new IconThemeService();
        const changed = vi.fn();
        service.onDidChange(changed);
        mockListeners.colorTheme.forEach(l => l());
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('picks up the theme once its extension gets installed', () => {
        mockSettings.iconTheme = 'later';
        service = new IconThemeService();
        expect(payloadOf(service)).toBeNull();
        const changed = vi.fn();
        service.onDidChange(changed);

        installIconTheme('later', 'later.json', { file: '_later' });
        mockListeners.extensions.forEach(l => l());
        expect(changed).toHaveBeenCalledTimes(1);
        expect(payloadOf(service)?.file).toBe('_later');
    });

    it('stops listening when disposed', () => {
        service = new IconThemeService();
        service.dispose();
        expect(mockListeners.configuration).toHaveLength(0);
        expect(mockListeners.colorTheme).toHaveLength(0);
        expect(mockListeners.extensions).toHaveLength(0);
        service = undefined;
    });
});
