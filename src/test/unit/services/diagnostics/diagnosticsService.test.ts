vi.mock('vscode', () => ({
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    DiagnosticTag: { Unnecessary: 1, Deprecated: 2 },
    extensions: { getExtension: vi.fn() },
}));

import { describe, expect, it, test, vi, type Mock } from "vitest";

import * as vscode from 'vscode';

import { collectDiagnostics, countDiagnostics, countFiles, documentationUrl, hasLanguageServer, isBuildTask, spelledProjects } from '../../../../services/diagnostics/diagnosticsService';
import { normalizePath } from '../../../../services/diagnostics/diagnosticsRollup';
import { pathSpeller, respellEntries } from '../../../../services/shared/linkedFolders';
import { remapCutPaths, solutionFileIndex } from '../../../../services/diagnostics/cutBuildPath';
import * as path from 'path';

const ALL = { errors: true, warnings: true, infos: true };
const WITHOUT_INFOS = { errors: true, warnings: true, infos: false };

const Error = 0, Warning = 1, Information = 2, Hint = 3;

const uri = (fsPath: string, scheme = 'file') => (({
    fsPath,
    scheme
}) as any);
const diag = (severity: number, line: number, message: string, code?: string | { value: string }, tags?: number[]) =>
    (({
        severity,
        message,
        code,
        tags,
        range: { start: { line } }
    }) as any);

describe('countDiagnostics', () => {
    test('counts errors and warnings per file', () => {
        const result = countDiagnostics([
            [uri('/repo/A.cs'), [diag(Error, 1, 'e1', 'CS1'), diag(Warning, 2, 'w1', 'CS2'), diag(Warning, 3, 'w2', 'CS3')]],
        ], WITHOUT_INFOS);
        expect(result.get(normalizePath('/repo/A.cs'))).toEqual({ errors: 1, warnings: 2, infos: 0 });
    });

    test('deduplicates the same error from build output and the language server', () => {
        const result = countDiagnostics([
            [uri('/repo/A.cs'), [
                diag(Error, 4, "The name 'x' does not exist in the current context [/repo/Api/Api.csproj]", 'CS0103'),
                diag(Error, 4, "The name 'x' does not exist in the current context", { value: 'CS0103' }),
                diag(Error, 4, "The name 'x' does not exist in the current context [/repo/Api/Api.csproj]", 'CS0103'),
            ]],
        ], WITHOUT_INFOS);
        expect(result.get(normalizePath('/repo/A.cs'))).toEqual({ errors: 1, warnings: 0, infos: 0 });
    });

    test('keeps distinct diagnostics on the same line', () => {
        const result = countDiagnostics([
            [uri('/repo/A.cs'), [diag(Error, 4, 'first', 'CS1'), diag(Error, 4, 'second', 'CS2')]],
        ], WITHOUT_INFOS);
        expect(result.get(normalizePath('/repo/A.cs'))?.errors).toBe(2);
    });

    test('counts infos and suggestions (hints) only when enabled', () => {
        const entries = [[uri('/repo/A.cs'), [diag(Information, 1, 'i', 'CA1'), diag(Hint, 2, "'new' expression can be simplified", 'IDE0090')]]] as const;
        expect(countDiagnostics(entries, WITHOUT_INFOS).size).toBe(0);
        expect(countDiagnostics(entries, ALL).get(normalizePath('/repo/A.cs'))).toEqual({ errors: 0, warnings: 0, infos: 2 });
    });

    test('never counts hints that only fade out unnecessary code', () => {
        const entries = [[uri('/repo/A.cs'), [diag(Hint, 1, 'Using directive is unnecessary.', 'IDE0005', [1])]]] as const;
        expect(countDiagnostics(entries, ALL).size).toBe(0);
    });

    test('ignores non-file URIs and files without counted diagnostics', () => {
        const result = countDiagnostics([
            [uri('/repo/A.cs', 'untitled'), [diag(Error, 1, 'e', 'CS1')]],
            [uri('/repo/B.cs'), []],
        ], WITHOUT_INFOS);
        expect(result.size).toBe(0);
    });
});

describe('collectDiagnostics', () => {
    const at = (line: number, character = 0) => ({ start: { line, character } });
    const full = (severity: number, line: number, message: string, code?: string | { value: string }, tags?: number[]) =>
        (({
            severity,
            message,
            code,
            tags,
            range: at(line)
        }) as any);

    test('lists deduplicated errors, warnings and messages with the project suffix stripped', () => {
        const files = collectForA([
            full(Error, 4, "The name 'x' does not exist [/repo/Api/Api.csproj]", 'CS0103'),
            full(Error, 4, "The name 'x' does not exist", { value: 'CS0103' }),
            full(Warning, 7, 'w', 'CS0168'),
            full(Information, 8, 'i', 'CA1822'),
            full(Hint, 9, "'new' expression can be simplified", 'IDE0090'),
            full(Hint, 1, 'Using directive is unnecessary.', 'IDE0005', [1]),
        ]);
        const file = files.get(normalizePath('/repo/A.cs'))!;
        expect(file.uri.fsPath).toBe('/repo/A.cs');
        expect(file.diagnostics.map(d => [d.severity, d.code, d.message, d.range.start.line])).toEqual([
            ['error', 'CS0103', "The name 'x' does not exist", 4],
            ['warning', 'CS0168', 'w', 7],
            ['info', 'CA1822', 'i', 8],
            ['info', 'IDE0090', "'new' expression can be simplified", 9],
        ]);
    });

    test('strips the project suffix also before the carriage return of Windows build output', () => {
        const files = collectForA([full(Warning, 15, "The variable 'unused' is declared but never used [c:\\Repo\\Core\\Core.csproj]\r", 'CS0168')]);
        expect(files.get(normalizePath('/repo/A.cs'))!.diagnostics.map(d => d.message)).toEqual(["The variable 'unused' is declared but never used"]);
    });

    test('merges the same file reported under two URIs', () => {
        const files = collectDiagnostics([
            [uri('/repo/A.cs'), [full(Error, 1, 'e', 'CS1')]],
            [uri('/repo/A.cs'), [full(Error, 1, 'e', 'CS1'), full(Warning, 2, 'w', 'CS2')]],
        ]);
        expect(files.get(normalizePath('/repo/A.cs'))!.diagnostics).toHaveLength(2);
    });

    test('counts derive from the collected diagnostics', () => {
        const files = collectForA([full(Error, 1, 'e', 'CS1'), full(Hint, 2, 'h', 'IDE1')]);
        expect(countFiles(files, WITHOUT_INFOS).get(normalizePath('/repo/A.cs'))).toEqual({ errors: 1, warnings: 0, infos: 0 });
        expect(countFiles(files, ALL).get(normalizePath('/repo/A.cs'))).toEqual({ errors: 1, warnings: 0, infos: 1 });
    });

    function collectForA(diagnostics: any[]) {
        return collectDiagnostics([[uri('/repo/A.cs'), diagnostics]]);
    }
});

describe('a solution open through a linked folder (#190)', () => {
    test('a cut path (#70) of a build by the real path finds its file in the project as open, and is listed under the link', () => {
        const spell = pathSpeller(['/home/me/Contoso-link'], p => (p === '/home/me/Contoso-link' ? '/data/Contoso' : p), path.posix);
        // the extension builds by the real path: MSBuild names the real project; the solution knows it by the linked one
        const files = solutionFileIndex([{ project: '/home/me/Contoso-link/Shop.Core/Shop.Core.csproj', files: ['/home/me/Contoso-link/Shop.Core/Orders/Order.cs'] }], path.posix, 'linux');
        const cut = [uri('/Order.cs'), [diag(Warning, 14, 'unused [/data/Contoso/Shop.Core/Shop.Core.csproj]', 'CS0168')]] as const;
        const key = (file: string) => file;
        expect(remapCutPaths([cut], () => false, uri, path.posix, key, () => files).map(([u]) => u.fsPath)).toEqual(['/Order.cs']);
        const entries = respellEntries(remapCutPaths([cut], () => false, uri, path.posix, key, () => spelledProjects(files, spell)), spell, uri, key);
        expect(entries.map(([u]) => u.fsPath)).toEqual(['/home/me/Contoso-link/Shop.Core/Orders/Order.cs']);
    });

    test('the build\'s real path and the language server\'s linked one are one file, listed once under the link', () => {
        const spell = pathSpeller(['/home/me/Contoso-link'], p => (p === '/home/me/Contoso-link' ? '/data/Contoso' : p), path.posix);
        const entries = respellEntries([
            [uri('/data/Contoso/src/Shop.Core/Orders/Order.cs'), [diag(Warning, 14, 'The variable \'unused\' is declared but never used', 'CS0168')]],
            [uri('/home/me/Contoso-link/src/Shop.Core/Orders/Order.cs'), [diag(Warning, 14, 'The variable \'unused\' is declared but never used', 'CS0168')]],
        ], spell, fsPath => uri(fsPath), file => file);
        const files = collectDiagnostics(entries);
        expect([...files.keys()]).toEqual([normalizePath('/home/me/Contoso-link/src/Shop.Core/Orders/Order.cs')]);
        expect([...files.values()][0].diagnostics).toHaveLength(1);
    });
});

describe('severity filter and documentation links', () => {
    it('counts only the severities the filter shows', () => {
        const entries = [[uri('/repo/A.cs'), [diag(Error, 1, 'e'), diag(Warning, 2, 'w'), diag(Hint, 3, 'h')]]] as const;
        expect(countDiagnostics(entries, { errors: false, warnings: true, infos: true }).get(normalizePath('/repo/A.cs')))
            .toEqual({ errors: 0, warnings: 1, infos: 1 });
        expect(countDiagnostics(entries, { errors: false, warnings: false, infos: false }).size).toBe(0);
    });

    it('keeps the analyzer link, or finds the docs page by prefix', () => {
        const target = { toString: () => 'https://example.com/rules/XY1' };
        const files = collectDiagnostics([[uri('/repo/A.cs'), [
            diag(Warning, 1, 'w', { value: 'XY1', target } as any),
            diag(Error, 2, 'e', 'CS0103'),
            diag(Warning, 3, 'x', 'MY001'),
        ]]]);
        expect(files.get(normalizePath('/repo/A.cs'))!.diagnostics.map(d => d.codeUrl)).toEqual([
            'https://example.com/rules/XY1',
            'https://learn.microsoft.com/dotnet/csharp/language-reference/compiler-messages/cs0103',
            undefined,
        ]);
        expect(documentationUrl('IDE0090')).toBe('https://learn.microsoft.com/dotnet/fundamentals/code-analysis/style-rules/ide0090');
        expect(documentationUrl('CA1822')).toBe('https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca1822');
        expect(documentationUrl('NETSDK1226')).toBe('https://learn.microsoft.com/dotnet/core/tools/sdk-errors/netsdk1226');
    });
});

describe('isBuildTask', () => {
    test('a task with $msCompile or of the Build group is a build', () => {
        expect(isBuildTask({ problemMatchers: ['$msCompile'], group: undefined })).toBe(true);
        expect(isBuildTask({ problemMatchers: [], group: { id: 'build' } as any })).toBe(true);
        expect(isBuildTask({ problemMatchers: ['$tsc'], group: { id: 'test' } as any })).toBe(false);
    });

    // tasks.json's `"problemMatcher": { "base": "$msCompile", ... }` does not reach the API's problemMatchers (only names do), and a task
    // need not be in the Build group: such a task is still a build when it runs dotnet build / MSBuild
    test('a task without $msCompile and outside the Build group is a build when it runs dotnet build or MSBuild', () => {
        const process = (command: string, args: string[] = []) => ({ problemMatchers: [], group: undefined, execution: { process: command, args } as any });
        const shell = (commandLine: string) => ({ problemMatchers: [], group: undefined, execution: { commandLine } as any });
        expect(isBuildTask(process('dotnet', ['build', 'src/Api/Api.csproj']))).toBe(true);
        expect(isBuildTask(process('/usr/share/dotnet/dotnet', ['msbuild', '-t:Rebuild']))).toBe(true);
        expect(isBuildTask(process('C:\\Program Files\\dotnet\\dotnet.exe', ['test']))).toBe(true);
        expect(isBuildTask(process('dotnet', ['publish', '-c', 'Release']))).toBe(true);
        expect(isBuildTask(process('msbuild.exe', ['Api.sln']))).toBe(true);
        expect(isBuildTask(shell('dotnet build Api.sln /property:GenerateFullPaths=true'))).toBe(true);
        expect(isBuildTask({ problemMatchers: [], group: undefined, execution: { command: 'dotnet', args: ['build'] } as any })).toBe(true);
        expect(isBuildTask(process('dotnet', ['restore']))).toBe(false);
        expect(isBuildTask(process('dotnet', ['ef', 'migrations', 'list']))).toBe(false);
        expect(isBuildTask(shell('npm run build'))).toBe(false);
        expect(isBuildTask({ problemMatchers: [], group: undefined })).toBe(false);
    });
});

describe('hasLanguageServer', () => {
    const installed = (...ids: string[]) => (vscode.extensions.getExtension as Mock).mockImplementation((id: string) => ids.includes(id) ? {} : undefined);

    test('C# files with either C# extension, F# files with Ionide only, .vb never', () => {
        installed('muhammad-sammy.csharp');
        expect(hasLanguageServer('/repo/Api/A.cs')).toBe(true);
        expect(hasLanguageServer('/repo/Lib/Lib.fs')).toBe(false);
        installed('ms-dotnettools.csharp', 'Ionide.Ionide-fsharp');
        expect(hasLanguageServer('/repo/Api/A.cs')).toBe(true);
        expect(hasLanguageServer('/repo/Lib/Lib.fs')).toBe(true);
        expect(hasLanguageServer('/repo/Lib/Lib.fsi')).toBe(true);
        expect(hasLanguageServer('/repo/Vb/Module1.vb')).toBe(false);
        expect(hasLanguageServer('/repo/Api/Api.csproj')).toBe(false);
        installed();
        expect(hasLanguageServer('/repo/Api/A.cs')).toBe(false);
        // vscode-roslyn-host: the Roslyn server without a C# extension
        installed('placeholder.csharp-language-server');
        expect(hasLanguageServer('/repo/Api/A.cs')).toBe(true);
        expect(hasLanguageServer('/repo/Lib/Lib.fs')).toBe(false);
    });
});
