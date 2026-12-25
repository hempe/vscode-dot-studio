// #210: on Windows the C# server keeps reporting on the editor of a file deleted from outside (its buffer, now a miscellaneous file),
// and the Error List listed that error after the next build. Paths as on Windows: the build reports C:\, VS Code's tabs c:\.
vi.mock('vscode', () => ({
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
}));
vi.mock('path', async () => (await vi.importActual<typeof import('path')>('path')).win32);

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { LiveDiagnostics } from '../../../../services/diagnostics/liveDiagnostics';
import { normalizePath } from '../../../../services/diagnostics/diagnosticsRollup';

const realPlatform = process.platform;
beforeAll(() => { Object.defineProperty(process, 'platform', { value: 'win32' }); });
afterAll(() => { Object.defineProperty(process, 'platform', { value: realPlatform }); });

const Error = 0;
const DOOMED_BUILD = 'C:\\Users\\runner\\Contoso\\src\\Shop.Core\\Orders\\Doomed.cs';
const DOOMED_EDITOR = 'c:\\Users\\runner\\Contoso\\src\\Shop.Core\\Orders\\Doomed.cs';
const BROKEN = 'c:\\Users\\runner\\Contoso\\src\\Shop.Core\\Orders\\Broken.cs';
const uri = (fsPath: string) => (({
    fsPath,
    scheme: 'file'
}) as any);
const build = (message: string) =>
    (({
        severity: Error,
        message: `${message} [C:\\Users\\runner\\Contoso\\src\\Shop.Core\\Shop.Core.csproj]`,
        source: 'cpp',
        code: 'CS0029',
        range: { start: { line: 4, character: 22 } }
    }) as any);
const live = (message: string) =>
    (({
        severity: Error,
        message,
        code: { value: 'CS0029' },
        range: { start: { line: 4, character: 22 } }
    }) as any);
const files = (...paths: string[]) => new Set(paths.map(p => normalizePath(p)));
const listed = (entries: readonly (readonly [any, readonly any[]])[]) =>
    entries.filter(([, ds]) => ds.length).map(([u, ds]) => [normalizePath(u.fsPath), ds.length]);

describe('a file open in an editor and deleted from outside (Windows, #210)', () => {
    test('after the next build the server\'s error of the deleted file is not listed', () => {
        const onDisk = new Set([normalizePath(DOOMED_EDITOR), normalizePath(BROKEN)]);
        const tracker = new LiveDiagnostics(() => true, fsPath => onDisk.has(normalizePath(fsPath)));
        const error = "Cannot implicitly convert type 'string' to 'int'";

        // The build lists the error; the file is opened and the server reports on it
        tracker.update([[uri(DOOMED_BUILD), [build(error)]]], files(), files(DOOMED_BUILD));
        expect(listed(tracker.update([[uri(DOOMED_EDITOR), [build(error), live(error)]]], files(DOOMED_EDITOR), files(DOOMED_EDITOR))))
            .toEqual([[normalizePath(DOOMED_EDITOR), 1]]);

        // Deleted from outside; the editor stays open and the server keeps reporting on its buffer
        onDisk.delete(normalizePath(DOOMED_EDITOR));
        tracker.buildStarted();
        const after = tracker.update([[uri(DOOMED_EDITOR), [live(error)]]], files(DOOMED_EDITOR), files(DOOMED_EDITOR));
        expect(listed(after)).toEqual([]);
    });

    test('a file that is still on disk keeps the server\'s errors', () => {
        const tracker = new LiveDiagnostics(() => true, () => true);
        const error = "Cannot implicitly convert type 'string' to 'int'";
        tracker.update([[uri(BROKEN), [live(error)]]], files(BROKEN), files(BROKEN));
        tracker.buildStarted();
        expect(listed(tracker.update([[uri(BROKEN), [live(error)]]], files(BROKEN), files(BROKEN)))).toEqual([[normalizePath(BROKEN), 1]]);
    });

    test('the build\'s entries of a deleted file that is not open stay until the next build', () => {
        const tracker = new LiveDiagnostics(() => true, () => false);
        expect(listed(tracker.update([[uri(DOOMED_BUILD), [build('e')]]], files(), files(DOOMED_BUILD)))).toEqual([[normalizePath(DOOMED_BUILD), 1]]);
    });

    test('a closed live file deleted from outside does not keep its saved errors', () => {
        const onDisk = new Set([normalizePath(DOOMED_EDITOR)]);
        const tracker = new LiveDiagnostics(() => true, fsPath => onDisk.has(normalizePath(fsPath)));
        tracker.update([[uri(DOOMED_EDITOR), [live('e')]]], files(DOOMED_EDITOR), files(DOOMED_EDITOR));
        tracker.closed(normalizePath(DOOMED_EDITOR));
        onDisk.delete(normalizePath(DOOMED_EDITOR));
        // The server cleared the closed file: nothing reported for it any more
        expect(listed(tracker.update([], files(), files(DOOMED_EDITOR)))).toEqual([]);
    });
});
