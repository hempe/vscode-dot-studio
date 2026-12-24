import { describe, expect, test, vi } from "vitest";
import * as path from 'path';
import { buildErrorRows, MISCELLANEOUS_FILES, summarizeErrorList } from '../../../../services/diagnostics/errorList';
import { normalizePath } from '../../../../services/diagnostics/diagnosticsRollup';
import { FileDiagnostics, ListedDiagnostic, ListedSeverity } from '../../../../services/diagnostics/diagnosticsService';

const root = path.resolve('/repo');
const p = (...parts: string[]) => path.join(root, ...parts);

const diag = (severity: ListedSeverity, line: number, character = 0, code = 'X1'): ListedDiagnostic =>
    (({
        severity,
        message: `${severity} at ${line}`,
        code,
        range: { start: { line, character } }
    }) as ListedDiagnostic);

const files = (entries: Record<string, ListedDiagnostic[]>) =>
    new Map<string, FileDiagnostics>(Object.entries(entries).map(([file, diagnostics]) =>
        [normalizePath(file), { uri: { fsPath: file } as FileDiagnostics['uri'], diagnostics }]));

const projects = [
    { name: 'Domain', path: p('Domain', 'Domain.csproj') },
    { name: 'Api', path: p('Api', 'Api.csproj') },
    { name: 'Api.Tests', path: p('Api', 'Tests', 'Api.Tests.csproj') },
];

describe('buildErrorRows', () => {
    test('one row per diagnostic with project, file relative to it, 1-based position', () => {
        const rows = buildErrorRows(files({ [p('Api', 'Controllers', 'Values.cs')]: [{ ...diag('warning', 4, 2, 'CS0168'), codeUrl: 'https://docs/cs0168' }] }), projects);
        expect(rows).toEqual([{
            id: expect.any(String), severity: 'warning', code: 'CS0168', codeUrl: 'https://docs/cs0168', message: 'warning at 4',
            project: 'Api', file: path.join('Controllers', 'Values.cs'), filePath: p('Api', 'Controllers', 'Values.cs'), line: 5, column: 3,
        }]);
    });

    test('a file belongs to the innermost project directory; others are Miscellaneous Files', () => {
        const rows = buildErrorRows(files({
            [p('Api', 'Tests', 'UserTests.cs')]: [diag('error', 1)],
            [p('build', 'tool.cs')]: [diag('error', 1)],
        }), projects);
        expect(rows.map(r => [r.project, r.file])).toEqual([['Api.Tests', 'UserTests.cs'], [MISCELLANEOUS_FILES, 'tool.cs']]);
    });

    test('sorted by severity, project, file and position', () => {
        const rows = buildErrorRows(files({
            [p('Domain', 'Order.cs')]: [diag('info', 1), diag('error', 9)],
            [p('Api', 'Program.cs')]: [diag('warning', 2, 5), diag('error', 3), diag('warning', 2, 1)],
        }), projects);
        expect(rows.map(r => `${r.severity} ${r.project} ${r.line}:${r.column}`)).toEqual([
            'error Api 4:1', 'error Domain 10:1', 'warning Api 3:2', 'warning Api 3:6', 'info Domain 2:1',
        ]);
        expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
    });
});

describe('summarizeErrorList', () => {
    test('counts every severity', () => {
        expect(summarizeErrorList(files({ [p('Api', 'A.cs')]: [diag('error', 1), diag('info', 2), diag('info', 3)] })))
            .toEqual({ errors: 1, warnings: 0, infos: 2 });
    });
});

describe('buildErrorRows on Windows (path.win32, process.platform win32)', () => {
    type Modules = {
        errorList: typeof import('../../../../services/diagnostics/errorList');
        rollup: typeof import('../../../../services/diagnostics/diagnosticsRollup');
    };
    /** errorList.ts and diagnosticsRollup.ts loaded with Windows' path module, as the extension runs there */
    const onWindows = <T>(fn: (modules: Modules) => T): T => {
        const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
        Object.defineProperty(process, 'platform', { value: 'win32' });
        try {
            let result: T | undefined;
            vi.isolateModules(async () => {
                vi.doMock('path', async () => (await vi.importActual<typeof import('path')>('path')).win32);
                result = fn({
                    errorList: await vi.importActual('../../../../services/diagnostics/errorList'),
                    rollup: await vi.importActual('../../../../services/diagnostics/diagnosticsRollup'),
                });
            });
            return result as T;
        } finally {
            Object.defineProperty(process, 'platform', platform);
            vi.dontMock('path');
        }
    };
    const project = { name: 'Shop.Core', path: 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\ws\\Contoso\\src\\Shop.Core\\Shop.Core.csproj' };
    const rowsFor = (fsPath: string) => onWindows(({ errorList, rollup }) => errorList.buildErrorRows(
        new Map([[rollup.normalizePath(fsPath), { uri: { fsPath } as FileDiagnostics['uri'], diagnostics: [diag('warning', 14, 12, 'CS0168')] }]]), [project]));

    test.each([
        ['the drive letter in lower case, as VS Code writes fsPath', 'c:\\Users\\runneradmin\\AppData\\Local\\Temp\\ws\\Contoso\\src\\Shop.Core\\Orders\\Order.cs'],
        ['other casing of the folders', 'C:\\USERS\\RunnerAdmin\\AppData\\Local\\Temp\\ws\\Contoso\\src\\shop.core\\Orders\\Order.cs'],
        ['forward slashes', 'C:/Users/runneradmin/AppData/Local/Temp/ws/Contoso/src/Shop.Core/Orders/Order.cs'],
    ])('a build message in the project is listed under it whatever the spelling of its path: %s', (_, fsPath) => {
        const [row] = rowsFor(fsPath);
        expect([row.project, row.file.toLowerCase()]).toEqual(['Shop.Core', 'orders\\order.cs']);
    });

    test('a path cut by a line break (only its end arrives) is Miscellaneous Files, as the Windows check showed', () => {
        expect(rowsFor('\\Order.cs')[0].project).toBe(MISCELLANEOUS_FILES);
    });
});
