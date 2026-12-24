const settings: Record<string, unknown> = {};
const configListeners: ((event: { affectsConfiguration: (key: string) => boolean }) => void)[] = [];
const items: any[] = [];
vi.mock('vscode', () => ({
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    DiagnosticTag: { Unnecessary: 1 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    window: {
        createStatusBarItem: (id: string, alignment: number, priority: number) => {
            const item = { id, alignment, priority, text: '', tooltip: undefined as unknown, command: undefined as unknown, name: '', visible: false,
                show() { this.visible = true; }, hide() { this.visible = false; }, dispose() { this.visible = false; } };
            items.push(item);
            return item;
        },
    },
    workspace: {
        getConfiguration: (section: string) => ({ get: (key: string, fallback: unknown) => settings[`${section}.${key}`] ?? fallback }),
        onDidChangeConfiguration: (listener: (event: { affectsConfiguration: (key: string) => boolean }) => void) => {
            configListeners.push(listener);
            return { dispose: () => configListeners.splice(configListeners.indexOf(listener), 1) };
        },
    },
}), { virtual: true });

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { ErrorListStatusBar, ERROR_LIST_STATUS_BAR_SETTING } from '../../../../services/diagnostics/errorListStatusBar';
import { collectDiagnostics } from '../../../../services/diagnostics/diagnosticsService';
import { LiveDiagnostics } from '../../../../services/diagnostics/liveDiagnostics';
import { normalizePath } from '../../../../services/diagnostics/diagnosticsRollup';

type Severity = 'error' | 'warning' | 'info';
const entry = (file: string, ...severities: Severity[]) => [file, {
    uri: { fsPath: file },
    diagnostics: severities.map(severity => ({ severity, message: 'm', range: { start: { line: 0, character: 0 } } })),
}] as const;

/** A stand-in for the DiagnosticsService: its files and its change event */
function fakeDiagnostics(initial: ReadonlyArray<ReturnType<typeof entry>>) {
    const listeners: (() => void)[] = [];
    const service = {
        files: new Map<string, any>(initial),
        onDidChange: (listener: () => void) => { listeners.push(listener); return { dispose: () => listeners.splice(listeners.indexOf(listener), 1) }; },
        set(next: ReadonlyArray<readonly [string, any]>) { service.files = new Map(next); listeners.forEach(listener => listener()); },
    };
    return service;
}

const changeSetting = (value: unknown) => {
    settings[ERROR_LIST_STATUS_BAR_SETTING] = value;
    configListeners.forEach(listener => listener({ affectsConfiguration: key => ERROR_LIST_STATUS_BAR_SETTING.startsWith(key) }));
};

describe('Error List in the status bar', () => {
    let bar: ErrorListStatusBar | undefined;
    beforeEach(() => {
        for (const key of Object.keys(settings)) { delete settings[key]; }
        items.length = 0;
    });
    afterEach(() => bar?.dispose());

    test("counts the Error List's errors and warnings with the error and warning codicons, like Problems' item", () => {
        const diagnostics = fakeDiagnostics([entry('/repo/a.cs', 'error', 'warning', 'info'), entry('/repo/b.cs', 'error', 'warning', 'warning')]);
        bar = new ErrorListStatusBar(diagnostics);
        bar.setDotnetWorkspace(true);
        expect(items).toHaveLength(1);
        expect(items[0].text).toBe('$(error) 2 $(warning) 3');
        expect(items[0].visible).toBe(true);
    });

    test('follows the Error List: a change of its entries changes the counts', () => {
        const diagnostics = fakeDiagnostics([entry('/repo/a.cs', 'error', 'warning')]);
        bar = new ErrorListStatusBar(diagnostics);
        bar.setDotnetWorkspace(true);
        diagnostics.set([entry('/repo/a.cs', 'warning')]);
        expect(items[0].text).toBe('$(error) 0 $(warning) 1');
    });

    test("counts what the Error List lists: the language server's live results replace the build's for an open file", () => {
        const A = '/repo/Api/A.cs', B = '/repo/Api/B.cs';
        const uri = (fsPath: string) => (({
            fsPath,
            scheme: 'file'
        }) as any);
        const build = (line: number, severity: number) => (({
            severity,
            message: `m${line} [/repo/Api/Api.csproj]`,
            source: 'cpp',
            code: 'CS0103',
            range: { start: { line } }
        }) as any);
        const live = (line: number, severity: number) => (({
            severity,
            message: `m${line}`,
            code: { value: 'CS0103' },
            range: { start: { line } }
        }) as any);
        const set = (...paths: string[]) => new Set(paths.map(p => normalizePath(p)));
        const tracker = new LiveDiagnostics(() => true);

        // The build: two errors in A, a warning in B
        const diagnostics = fakeDiagnostics([]);
        bar = new ErrorListStatusBar(diagnostics);
        bar.setDotnetWorkspace(true);
        diagnostics.set([...collectDiagnostics(tracker.update([[uri(A), [build(1, 0), build(2, 0)]], [uri(B), [build(3, 1)]]], set(), set(A, B)))]);
        expect(items[0].text).toBe('$(error) 2 $(warning) 1');

        // A is open and the language server reports one error left (one fixed) and a new warning: they replace the build's for A
        diagnostics.set([...collectDiagnostics(tracker.update(
            [[uri(A), [build(1, 0), build(2, 0), live(1, 0), live(5, 1)]], [uri(B), [build(3, 1)]]], set(A), set(A)))]);
        expect(items[0].text).toBe('$(error) 1 $(warning) 2');
    });

    test('a click shows the Error List; the tooltip names what it counts', () => {
        bar = new ErrorListStatusBar(fakeDiagnostics([entry('/repo/a.cs', 'error', 'warning', 'warning')]));
        bar.setDotnetWorkspace(true);
        expect(items[0].command).toBe('shinobi.errorList.show');
        expect(items[0].name).toBe('Error List');
        const tooltip = String(items[0].tooltip);
        expect(tooltip).toContain('1 error');
        expect(tooltip).toContain('2 warnings');
        expect(tooltip).toMatch(/build/i);
        expect(tooltip).toMatch(/language server/i);
    });

    test('hidden in a workspace without .NET (like the Error List view), shown once one is found', () => {
        bar = new ErrorListStatusBar(fakeDiagnostics([entry('/repo/a.cs', 'error')]));
        expect(items[0].visible).toBe(false);
        bar.setDotnetWorkspace(false);
        expect(items[0].visible).toBe(false);
        bar.setDotnetWorkspace(true);
        expect(items[0].visible).toBe(true);
        bar.setDotnetWorkspace(false);
        expect(items[0].visible).toBe(false);
    });

    test('shown with no errors and no warnings, as Problems shows 0 0', () => {
        bar = new ErrorListStatusBar(fakeDiagnostics([]));
        bar.setDotnetWorkspace(true);
        expect(items[0].text).toBe('$(error) 0 $(warning) 0');
        expect(items[0].visible).toBe(true);
    });

    test('the setting shinobi.errorList.statusBar turns it off and on again, at once', () => {
        expect(ERROR_LIST_STATUS_BAR_SETTING).toBe('shinobi.errorList.statusBar');
        settings[ERROR_LIST_STATUS_BAR_SETTING] = false;
        bar = new ErrorListStatusBar(fakeDiagnostics([entry('/repo/a.cs', 'error')]));
        bar.setDotnetWorkspace(true);
        expect(items[0].visible).toBe(false);
        changeSetting(true);
        expect(items[0].visible).toBe(true);
        changeSetting(false);
        expect(items[0].visible).toBe(false);
    });

    test('dispose stops following the Error List and the settings', () => {
        const diagnostics = fakeDiagnostics([]);
        bar = new ErrorListStatusBar(diagnostics);
        bar.dispose();
        bar = undefined;
        expect(configListeners).toHaveLength(0);
    });
});
