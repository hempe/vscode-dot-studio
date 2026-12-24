vi.mock('vscode', () => ({}), { virtual: true });
import { describe, expect, it, vi } from "vitest";
import * as path from 'path';
import { remapCutPaths, resolveCutPath, solutionFileIndex } from '../../../../services/diagnostics/cutBuildPath';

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

    it('without the solution\'s files: a file not in the project folder itself (the cut took its subfolder) stays unresolved', () => {
        const exists = existing('C:\\repo\\src\\Shop.Core\\Orders\\Order.cs');
        expect(resolveCutPath('\\Order.cs', message(), exists, p)).toBeUndefined();
    });

    it('leaves real paths alone: a full path, a file that exists at the root of a drive, a message without a project', () => {
        const exists = existing('C:\\repo\\src\\Shop.Core\\Order.cs', 'C:\\Order.cs');
        expect(resolveCutPath('C:\\repo\\src\\Shop.Core\\Orders\\Order.cs', message(), exists, p)).toBeUndefined();
        expect(resolveCutPath('C:\\Order.cs', message(), exists, p)).toBeUndefined();
        expect(resolveCutPath('\\Order.cs', 'Dereference of a possibly null reference.', exists, p)).toBeUndefined();
    });

    describe('a file in a subfolder: matched by its name among the solution\'s files', () => {
        const core = 'C:\\repo\\src\\Shop.Core\\Shop.Core.csproj';
        const web = 'C:\\repo\\src\\Shop.Web\\Shop.Web.csproj';
        const coreOrder = 'C:\\repo\\src\\Shop.Core\\Orders\\Order.cs';
        const nothing = () => false;
        const index = (projects: { project: string; files?: readonly string[] }[], platform = 'win32') => solutionFileIndex(projects, p, platform);

        it('one file of that name in the solution: the entry goes to it, with or without the project in the message', () => {
            const files = index([{ project: core, files: [coreOrder, 'C:\\repo\\src\\Shop.Core\\Program.cs'] }, { project: web, files: ['C:\\repo\\src\\Shop.Web\\Program.cs'] }]);
            expect(resolveCutPath('\\Order.cs', message(core), nothing, p, files)).toBe(coreOrder);
            expect(resolveCutPath('\\Order.cs', 'warning CS0168: The variable \'e\' is declared but never used', nothing, p, files)).toBe(coreOrder);
        });

        it('the project folder itself still comes first', () => {
            const direct = 'C:\\repo\\src\\Shop.Core\\Order.cs';
            const files = index([{ project: core, files: [direct, coreOrder] }]);
            expect(resolveCutPath('\\Order.cs', message(core), existing(direct), p, files)).toBe(direct);
        });

        it('ambiguous: two files of that name stay unresolved, unless the project in the message has only one of them', () => {
            const webOrder = 'C:\\repo\\src\\Shop.Web\\Models\\Order.cs';
            const files = index([{ project: core, files: [coreOrder] }, { project: web, files: [webOrder] }]);
            expect(resolveCutPath('\\Order.cs', 'no project here', nothing, p, files)).toBeUndefined();
            expect(resolveCutPath('\\Order.cs', message(core), nothing, p, files)).toBe(coreOrder);
            expect(resolveCutPath('\\Order.cs', message(web), nothing, p, files)).toBe(webOrder);
            const twice = index([{ project: core, files: [coreOrder, 'C:\\repo\\src\\Shop.Core\\Legacy\\Order.cs'] }]);
            expect(resolveCutPath('\\Order.cs', message(core), nothing, p, twice)).toBeUndefined();
        });

        it('the project the message names has no file of that name: unresolved, not another project\'s file', () => {
            const files = index([{ project: core, files: [coreOrder] }, { project: web, files: [] }]);
            expect(resolveCutPath('\\Order.cs', message(web), nothing, p, files)).toBeUndefined();
        });

        it('a project MSBuild has not listed yet: no match in it, and no solution-wide match (it could have the same name)', () => {
            const files = index([{ project: core, files: [coreOrder] }, { project: web }]);
            expect(resolveCutPath('\\Order.cs', 'no project here', nothing, p, files)).toBeUndefined();
            expect(resolveCutPath('\\Order.cs', message(core), nothing, p, files)).toBe(coreOrder);
            expect(resolveCutPath('\\Order.cs', message(web), nothing, p, files)).toBeUndefined();
        });

        it('case: on Windows and macOS a name matches in any case, on Linux only in its own', () => {
            const files = [{ project: core, files: [coreOrder] }];
            expect(resolveCutPath('\\ORDER.CS', message(core.toLowerCase()), nothing, p, index(files))).toBe(coreOrder);
            const posix = path.posix;
            const linux = solutionFileIndex([{ project: '/repo/Shop.Core/Shop.Core.csproj', files: ['/repo/Shop.Core/Orders/Order.cs'] }], posix, 'linux');
            expect(resolveCutPath('/order.cs', 'no project', nothing, posix, linux)).toBeUndefined();
            expect(resolveCutPath('/Order.cs', 'no project', nothing, posix, linux)).toBe('/repo/Shop.Core/Orders/Order.cs');
        });

        it('files outside the projects do not count: only the files MSBuild lists for a project', () => {
            // C:\repo\tools\Order.cs exists on disk but no project includes it
            const files = index([{ project: core, files: [coreOrder] }]);
            expect(resolveCutPath('\\Order.cs', 'no project', existing('C:\\repo\\tools\\Order.cs', coreOrder), p, files)).toBe(coreOrder);
        });

        it('a linked file: found through the project that links it, once even when two projects link it', () => {
            const shared = 'C:\\repo\\Shared\\Money.cs';
            const files = index([{ project: core, files: [coreOrder, shared] }, { project: web, files: [shared.toLowerCase()] }]);
            expect(resolveCutPath('\\Money.cs', message(core), nothing, p, files)).toBe(shared);
            expect(resolveCutPath('\\Money.cs', 'no project', nothing, p, files)).toBe(shared);
        });

        it('only cut paths: a full path that does not exist is not moved to a file of the same name', () => {
            const files = index([{ project: core, files: [coreOrder] }]);
            expect(resolveCutPath('C:\\elsewhere\\Order.cs', 'no project', nothing, p, files)).toBeUndefined();
        });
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

        it('moves a cut path of a file in a subfolder to the one file of that name in the solution', () => {
            const order = 'C:\\repo\\src\\Shop.Core\\Orders\\Order.cs';
            const files = solutionFileIndex([{ project, files: [order] }], p, 'win32');
            const build = diagnostic(message());
            const result = remapCutPaths([[uri('\\Order.cs'), [build]]], existing(), fsPath => uri(fsPath), p, file => p.normalize(file).toLowerCase(), () => files);
            expect(result).toEqual([[uri(order), [build]]]);
        });

        it('keeps what it cannot resolve where it was, and leaves other entries as they are', () => {
            const entries: Entry[] = [[uri('\\Order.cs'), [diagnostic(message())]], [uri('Untitled-1', 'untitled'), []]];
            expect(remap(entries, existing())).toEqual(entries);
        });
    });
});
