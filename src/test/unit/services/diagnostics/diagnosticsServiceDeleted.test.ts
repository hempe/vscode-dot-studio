// A code file the Error List lists, deleted while no editor shows it (chain 3.5 on Windows, CI 52596673723; macOS #222): the C# server
// had loaded Broken.cs as a loose file and no diagnostics event came after the delete, so its CS0029 stayed listed until the next build.
// The delete itself recomputes the list; a file that is neither open nor listed changes nothing.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const h = vi.hoisted(() => ({
    diagnostics: [] as [any, any[]][],
    deleted: [] as ((uri: any) => void)[],
}));

vi.mock('vscode', () => {
    class EventEmitter { event = () => ({ dispose() { } }); fire() { } dispose() { } }
    const event = () => ({ dispose() { } });
    return {
        DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
        DiagnosticTag: { Unnecessary: 1, Deprecated: 2 },
        EventEmitter,
        Disposable: { from: (...items: any[]) => ({ dispose: () => items.forEach(item => item.dispose?.()) }) },
        Uri: { file: (fsPath: string) => ({ fsPath, scheme: 'file' }) },
        TabInputText: class { },
        TabInputTextDiff: class { },
        extensions: { getExtension: (id: string) => id === 'ms-dotnettools.csharp' ? {} : undefined },
        languages: { onDidChangeDiagnostics: event, getDiagnostics: () => h.diagnostics },
        window: { tabGroups: { all: [], onDidChangeTabs: event } },
        workspace: {
            onDidChangeTextDocument: event,
            onDidChangeConfiguration: event,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback, inspect: () => undefined }),
            createFileSystemWatcher: () => ({
                onDidDelete: (listener: (uri: any) => void) => { h.deleted.push(listener); return { dispose() { } }; },
                dispose() { },
            }),
        },
        tasks: { onDidStartTask: event },
    };
});

import { DiagnosticsService } from '../../../../services/diagnostics/diagnosticsService';
import { normalizePath } from '../../../../services/diagnostics/diagnosticsRollup';

const live = (message: string) => ({ severity: 0, message, code: { value: 'CS0029' }, range: { start: { line: 4, character: 22 } } });

describe('a listed code file deleted while it is closed', () => {
    let dir: string;
    let service: DiagnosticsService;

    beforeEach(() => {
        vi.useFakeTimers();
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diagnostics-deleted-'));
        h.diagnostics = [];
        h.deleted = [];
    });
    afterEach(() => {
        service?.dispose();
        vi.useRealTimers();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    test('leaves the Error List once it is deleted, without a build or another diagnostics event', () => {
        const broken = path.join(dir, 'Broken.cs');
        fs.writeFileSync(broken, 'class Broken { int Value() => "x"; }');
        // The server's loose-file result for the closed file, as VS Code keeps it
        h.diagnostics = [[{ fsPath: broken, scheme: 'file' }, [live("Cannot implicitly convert type 'string' to 'int'")]]];
        service = new DiagnosticsService();
        expect([...service.files.keys()]).toEqual([normalizePath(broken)]);

        fs.rmSync(broken);
        h.deleted.forEach(listener => listener({ fsPath: broken, scheme: 'file' }));
        vi.advanceTimersByTime(1000);

        expect([...service.files.keys()]).toEqual([]);
    });

    test('a deleted file that is neither open nor listed does not recompute', () => {
        service = new DiagnosticsService();
        const recompute = vi.spyOn(service, 'recompute');
        h.deleted.forEach(listener => listener({ fsPath: path.join(dir, 'Other.cs'), scheme: 'file' }));
        vi.advanceTimersByTime(1000);
        expect(recompute).not.toHaveBeenCalled();
    });
});
