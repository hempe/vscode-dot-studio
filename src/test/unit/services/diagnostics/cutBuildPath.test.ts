jest.mock('vscode', () => ({}), { virtual: true });
import * as path from 'path';
import { remapCutPaths, resolveCutPath } from '../../../../services/diagnostics/cutBuildPath';

/**
 * #70: on Windows a build task of your own can report a warning's path cut to its file name (`\Order.cs`); VS Code's problem
 * matcher then gives the diagnostic the file `\Order.cs`. The project MSBuild appends to the message says where it belongs.
 * Windows paths with path.win32, whatever the host.
 */
describe('build paths cut to the file name (#70)', () => {
    const p = path.win32;
    const project = 'C:\\repo\\src\\Shop.Core\\Shop.Core.csproj';
    const message = (file = project) => `Dereference of a possibly null reference. [${file}]`;
    const existing = (...files: string[]) => (file: string) => files.some(f => f.toLowerCase() === file.toLowerCase());

    it('resolves the file name relative to the project MSBuild names, as MSBuild means a relative path', () => {
        const exists = existing('C:\\repo\\src\\Shop.Core\\Order.cs');
        expect(resolveCutPath('\\Order.cs', message(), exists, p)).toBe('C:\\repo\\src\\Shop.Core\\Order.cs');
        expect(resolveCutPath('c:\\Order.cs', message(), exists, p)).toBe('C:\\repo\\src\\Shop.Core\\Order.cs');
        expect(resolveCutPath('\\Order.cs', message(`${project}::TargetFramework=net10.0`) + '\r', exists, p)).toBe('C:\\repo\\src\\Shop.Core\\Order.cs');
    });

    it('a project built through the solution: relative to the project, not the solution', () => {
        const exists = existing('C:\\repo\\src\\Shop.Core\\Order.cs', 'C:\\repo\\Order.cs');
        expect(resolveCutPath('\\Order.cs', message(), exists, p)).toBe('C:\\repo\\src\\Shop.Core\\Order.cs');
    });

    it('never guesses: a file not in the project folder itself (the cut took its subfolder) stays unresolved', () => {
        const exists = existing('C:\\repo\\src\\Shop.Core\\Orders\\Order.cs');
        expect(resolveCutPath('\\Order.cs', message(), exists, p)).toBeUndefined();
    });

    it('leaves real paths alone: a full path, a file that exists at the root of a drive, a message without a project', () => {
        const exists = existing('C:\\repo\\src\\Shop.Core\\Order.cs', 'C:\\Order.cs');
        expect(resolveCutPath('C:\\repo\\src\\Shop.Core\\Orders\\Order.cs', message(), exists, p)).toBeUndefined();
        expect(resolveCutPath('C:\\Order.cs', message(), exists, p)).toBeUndefined();
        expect(resolveCutPath('\\Order.cs', 'Dereference of a possibly null reference.', exists, p)).toBeUndefined();
    });

    describe('remapCutPaths', () => {
        type Uri = { scheme: string; fsPath: string };
        type Entry = readonly [Uri, readonly { message: string }[]];
        const uri = (fsPath: string, scheme = 'file'): Uri => ({ scheme, fsPath });
        const diagnostic = (text: string) => ({ message: text });
        const remap = (entries: Entry[], exists: (file: string) => boolean) =>
            remapCutPaths(entries, exists, fsPath => uri(fsPath), p, file => p.normalize(file).toLowerCase());

        it('moves the diagnostics of a cut path to the project\'s file, merged with that file\'s own entry', () => {
            const real = uri('C:\\repo\\src\\Shop.Core\\Order.cs');
            const live = diagnostic('CS8602 live');
            const build = diagnostic(message());
            const result = remap([[real, [live]], [uri('\\Order.cs'), [build]]], existing(real.fsPath));
            expect(result).toEqual([[real, [live, build]]]);
        });

        it('splits a cut path two projects share by the project of each diagnostic', () => {
            const other = 'C:\\repo\\src\\Shop.Web\\Shop.Web.csproj';
            const exists = existing('C:\\repo\\src\\Shop.Core\\Order.cs', 'C:\\repo\\src\\Shop.Web\\Order.cs');
            const result = remap([[uri('\\Order.cs'), [diagnostic(message()), diagnostic(message(other))]]], exists);
            expect(result.map(([u, ds]) => [u.fsPath, ds.length])).toEqual([
                ['C:\\repo\\src\\Shop.Core\\Order.cs', 1],
                ['C:\\repo\\src\\Shop.Web\\Order.cs', 1],
            ]);
        });

        it('keeps what it cannot resolve where it was, and leaves other entries as they are', () => {
            const entries: Entry[] = [[uri('\\Order.cs'), [diagnostic(message())]], [uri('Untitled-1', 'untitled'), []]];
            expect(remap(entries, existing())).toEqual(entries);
        });
    });
});
