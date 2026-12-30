vi.mock('vscode', () => ({
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
}));

import { describe, expect, test, vi } from "vitest";

import { isBuildDiagnostic, LiveDiagnostics } from '../../../../services/diagnostics/liveDiagnostics';
import { normalizePath } from '../../../../services/diagnostics/diagnosticsRollup';

const Error = 0, Warning = 1, Hint = 3;
const A = '/repo/Api/A.cs';
const B = '/repo/Api/B.cs';
const uri = (fsPath: string) => (({
    fsPath,
    scheme: 'file'
}) as any);
const build = (line: number, message: string, severity = Error) =>
    (({
        severity,
        message: `${message} [/repo/Api/Api.csproj]`,
        source: 'cpp',
        code: 'CS0103',
        range: { start: { line } }
    }) as any);
const live = (line: number, message: string, severity = Error) =>
    (({
        severity,
        message,
        code: { value: 'CS0103' },
        range: { start: { line } }
    }) as any);
const files = (...paths: string[]) => new Set(paths.map(p => normalizePath(p)));
const messages = (entries: readonly (readonly [any, readonly any[]])[], path: string) =>
    entries.filter(([u]) => u.fsPath === path).flatMap(([, ds]) => ds.map(d => d.message));

describe('isBuildDiagnostic', () => {
    test("the build's: source cpp ($msCompile) or the project at the end of the message", () => {
        expect(isBuildDiagnostic(build(1, 'x'))).toBe(true);
        expect(isBuildDiagnostic({ ...live(1, 'x [/repo/A.csproj]\r') })).toBe(true);
        expect(isBuildDiagnostic({ ...live(1, 'x'), source: 'cpp' })).toBe(true);
        expect(isBuildDiagnostic(live(1, 'x'))).toBe(false);
        expect(isBuildDiagnostic({ ...live(1, 'x'), source: 'csharp' })).toBe(false);
    });

    test('the project MSBuild appends: any project or solution file, a multi-targeted project with its framework, on Windows with \\r', () => {
        for (const suffix of ['[/repo/Api/Api.fsproj]', '[/repo/Api/Api.vbproj]', '[C:\\repo\\dirs.proj]', '[/repo/Api.sln]', '[/repo/Api.slnx]',
            '[/repo/Api/Api.csproj::TargetFramework=net8.0]', '[C:\\repo\\Api\\Api.csproj]\r']) {
            expect(isBuildDiagnostic(live(1, `x ${suffix}`))).toBe(true);
        }
    });

    test("a live message that ends in brackets is not the build's; a custom problem matcher's own source with the project is", () => {
        expect(isBuildDiagnostic(live(1, "Use 'x' instead [IDE0090]"))).toBe(false);
        expect(isBuildDiagnostic(live(1, "Cannot convert 'int' to 'int[]' [see docs]"))).toBe(false);
        expect(isBuildDiagnostic({ ...live(1, 'x [/repo/Api/Api.csproj]'), source: 'dotnet-build' })).toBe(true);
    });
});

describe('LiveDiagnostics', () => {
    test('files that are not open keep the build result', () => {
        const tracker = new LiveDiagnostics();
        const result = tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        expect(messages(result, A)).toEqual(['e [/repo/Api/Api.csproj]']);
    });

    test('an open file keeps the build result until the language server reports on it', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        // Opened; the build reports nothing new and the server has not reported yet
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(A), files()), A)).toEqual(['e [/repo/Api/Api.csproj]']);
    });

    test("an open file the language server reported on lists the live results only: a fixed error leaves at once", () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e'), build(9, 'gone')]]], files(), files(A));
        // The server reports the error that is still there (the fixed one is not reported)
        const result = tracker.update([[uri(A), [build(4, 'e'), build(9, 'gone'), live(4, 'e')]]], files(A), files(A));
        expect(messages(result, A)).toEqual(['e']);
        // Fixed: the server reports nothing for the file
        expect(messages(tracker.update([[uri(A), [build(4, 'e'), build(9, 'gone')]]], files(A), files(A)), A)).toEqual([]);
    });

    test("#204: the server's first, empty or hints-only report on an opened file does not hide the build's warning", () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'w', Warning)]]], files(), files(A));
        // Opened: one of the server's diagnostic kinds reports nothing yet (VS Code still fires a change), then hints only
        expect(messages(tracker.update([[uri(A), [build(4, 'w', Warning)]]], files(A), files(A)), A)).toEqual(['w [/repo/Api/Api.csproj]']);
        expect(messages(tracker.update([[uri(A), [build(4, 'w', Warning), live(2, 'hint', Hint)]]], files(A), files(A)), A))
            .toEqual(['w [/repo/Api/Api.csproj]', 'hint']);
        // Its compiler warnings arrive: the live results count
        expect(messages(tracker.update([[uri(A), [build(4, 'w', Warning), live(2, 'hint', Hint), live(4, 'w', Warning)]]], files(A), files(A)), A))
            .toEqual(['hint', 'w']);
    });

    test('#204: an opened file that was edited lists the live results at its next change, also when the server reports nothing (fixed)', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'w', Warning)]]], files(), files(A));
        expect(messages(tracker.update([[uri(A), [build(4, 'w', Warning)]]], files(A), files(A)), A)).toEqual(['w [/repo/Api/Api.csproj]']);
        // The warning's line is deleted: the server reports nothing for the file
        tracker.edited(normalizePath(A));
        expect(messages(tracker.update([[uri(A), [build(4, 'w', Warning)]]], files(A), files(A)), A)).toEqual([]);
    });

    test('#204: an edit before closing does not count for the next opening', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'w', Warning)]]], files(A), files(A));
        tracker.edited(normalizePath(A));
        tracker.closed(normalizePath(A));
        expect(messages(tracker.update([[uri(A), [build(4, 'w', Warning)]]], files(A), files(A)), A)).toEqual(['w [/repo/Api/Api.csproj]']);
    });

    test("a change of only the build's diagnostics does not make a file live", () => {
        const tracker = new LiveDiagnostics();
        tracker.update([], files(A), files());
        const result = tracker.update([[uri(A), [build(4, 'e')]]], files(A), files(A));
        expect(messages(result, A)).toEqual(['e [/repo/Api/Api.csproj]']);
    });

    test('a new build of an open live file is replaced by the live results too', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [live(4, 'e')]]], files(A), files(A));
        tracker.buildStarted();
        const result = tracker.update([[uri(A), [live(4, 'e'), build(4, 'e')]]], files(A), files(A));
        expect(messages(result, A)).toEqual(['e']);
    });

    test("a live file closed keeps its last live errors and warnings, not the build's, until the next build", () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e'), build(9, 'fixed')]]], files(), files(A));
        tracker.update([[uri(A), [build(4, 'e'), build(9, 'fixed'), live(4, 'e'), live(5, 'hint', Hint), live(6, 'w', Warning)]]], files(A), files(A));
        tracker.closed(normalizePath(A));
        // The server's diagnostics of the closed file are gone; the build's stay in VS Code
        const closed = tracker.update([[uri(A), [build(4, 'e'), build(9, 'fixed')]]], files(), files(A));
        expect(messages(closed, A)).toEqual(['e', 'w']);
        // Also when VS Code has nothing for the file
        expect(messages(tracker.update([], files(), files(A)), A)).toEqual(['e', 'w']);

        tracker.buildStarted();
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A)), A)).toEqual(['e [/repo/Api/Api.csproj]']);
    });

    test('a closed file without live errors lists nothing until the next build', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        tracker.edited(normalizePath(A));
        tracker.update([[uri(A), [build(4, 'e'), live(5, 'hint', Hint)]]], files(A), files(A));
        tracker.update([[uri(A), [build(4, 'e')]]], files(A), files(A));
        tracker.closed(normalizePath(A));
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A)), A)).toEqual([]);
    });

    test('closing a file that never was live changes nothing', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(A), files(A));
        tracker.closed(normalizePath(A));
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(), files()), A)).toEqual(['e [/repo/Api/Api.csproj]']);
    });

    test('a file opened again lists the live results once the server reports', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        tracker.update([[uri(A), [build(4, 'e'), live(4, 'e')]]], files(A), files(A));
        tracker.closed(normalizePath(A));
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        // Opened again, fixed meanwhile: the server reports nothing new yet, so the closed file's errors stay
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(A), files()), A)).toEqual(['e']);
        expect(messages(tracker.update([[uri(A), [build(4, 'e'), live(7, 'new')]]], files(A), files(A)), A)).toEqual(['new']);
    });

    test('only code files become live; other files and other open files keep the build result', () => {
        const tracker = new LiveDiagnostics();
        const csproj = '/repo/Api/Api.csproj';
        const result = tracker.update([
            [uri(csproj), [build(0, 'NU1603'), live(0, 'xml')]],
            [uri(B), [build(2, 'b')]],
        ], files(csproj), files(csproj, B));
        expect(messages(result, csproj)).toEqual(['NU1603 [/repo/Api/Api.csproj]', 'xml']);
        expect(messages(result, B)).toEqual(['b [/repo/Api/Api.csproj]']);
    });

    test("a closed live file lists the build's result again when the build reports something else for it, also without buildStarted", () => {
        // A build the extension does not see starting (a task outside the Build group, with a problem matcher written as an object)
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        tracker.update([[uri(A), [build(4, 'e'), live(4, 'e')]]], files(A), files(A));
        tracker.update([[uri(A), [build(4, 'e')]]], files(A), files(A));
        tracker.closed(normalizePath(A));
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A)), A)).toEqual([]);
        // The build broke the file again (a change in another file): its new error shows
        expect(messages(tracker.update([[uri(A), [build(7, 'broken')]]], files(), files(A)), A)).toEqual(['broken [/repo/Api/Api.csproj]']);
    });

    test('a closed live file without any diagnostics shows the next build error for it, also without buildStarted', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        tracker.update([[uri(A), [build(4, 'e'), live(4, 'e')]]], files(A), files(A));
        tracker.update([[uri(A), []]], files(A), files(A));
        tracker.closed(normalizePath(A));
        expect(messages(tracker.update([], files(), files(A)), A)).toEqual([]);
        expect(messages(tracker.update([[uri(A), [build(2, 'new')]]], files(), files(A)), A)).toEqual(['new [/repo/Api/Api.csproj]']);
    });

    test('a file becomes live only where a language server for it is installed: other diagnostics (a spell checker) do not hide the build', () => {
        const F = '/repo/Lib/Lib.fs';
        // No F# language server: a spell checker's report on the open file does not make it live
        const tracker = new LiveDiagnostics(file => file.endsWith('.cs'));
        tracker.update([[uri(F), [build(4, 'e')]]], files(), files(F));
        const result = tracker.update([[uri(F), [build(4, 'e'), { ...live(1, 'Unknown word'), source: 'cSpell' }]]], files(F), files(F));
        expect(messages(result, F)).toEqual(['e [/repo/Api/Api.csproj]', 'Unknown word']);
        tracker.closed(normalizePath(F));
        expect(messages(tracker.update([[uri(F), [build(4, 'e')]]], files(), files(F)), F)).toEqual(['e [/repo/Api/Api.csproj]']);
    });

    test('a closed live file the language server keeps reporting on (fullSolution analysis) lists each error once (#33)', () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        tracker.update([[uri(A), [build(4, 'e'), live(4, 'e'), live(6, 'w', Warning)]]], files(A), files(A));
        tracker.closed(normalizePath(A));
        // The server still reports the closed file: the same errors, not a second copy
        expect(messages(tracker.update([[uri(A), [build(4, 'e'), live(4, 'e'), live(6, 'w', Warning)]]], files(), files()), A)).toEqual(['e', 'w']);
        expect(messages(tracker.update([[uri(A), [build(4, 'e'), live(4, 'e'), live(6, 'w', Warning)]]], files(), files(A)), A)).toEqual(['e', 'w']);
        // Its server clears a closed file's diagnostics (openFiles scope): the saved errors stay
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A)), A)).toEqual(['e', 'w']);
    });

    test("a closed live file the language server reports other errors for lists the server's result, also when it then reports nothing (#33)", () => {
        const tracker = new LiveDiagnostics();
        tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A));
        tracker.update([[uri(A), [build(4, 'e'), live(4, 'e')]]], files(A), files(A));
        tracker.closed(normalizePath(A));
        // A change in another file breaks this one too: the server reports the closed file, the saved copy goes
        expect(messages(tracker.update([[uri(A), [build(4, 'e'), live(4, 'e'), live(8, 'other')]]], files(), files(A)), A)).toEqual(['e', 'other']);
        // Then fixed from elsewhere: the server's empty result counts, neither the saved nor the build's error comes back
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A)), A)).toEqual([]);
        expect(messages(tracker.update([], files(), files(A)), A)).toEqual([]);
        // The next build lists the build's result again
        tracker.buildStarted();
        expect(messages(tracker.update([[uri(A), [build(4, 'e')]]], files(), files(A)), A)).toEqual(['e [/repo/Api/Api.csproj]']);
    });

    test('non-file diagnostics pass through', () => {
        const tracker = new LiveDiagnostics();
        const git = { fsPath: A, scheme: 'git' } as any;
        expect(tracker.update([[git, [live(1, 'x')]]], files(A), files(A))).toEqual([[git, [live(1, 'x')]]]);
    });
});
