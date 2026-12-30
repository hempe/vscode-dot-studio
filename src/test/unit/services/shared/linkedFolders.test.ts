import * as path from 'path';
import { pathSpeller, realFilePath, respellEntries } from '../../../../services/shared/linkedFolders';

// The solution is open through a link: /home/me/Contoso-link -> /data/Contoso (macOS: /var -> /private/var).
// MSBuild and the compiler report /data/Contoso/... (#190).
const links: Record<string, string> = {
    '/home/me/Contoso-link': '/data/Contoso',
    '/home/me/Contoso-link/src/Lib': '/elsewhere/Lib',
};
const realpath = (p: string) => links[p] ?? p;

describe('pathSpeller', () => {
    it('spells a real path under the linked folder the solution is open in', () => {
        const spell = pathSpeller(['/home/me/Contoso-link'], realpath, path.posix);
        expect(spell('/data/Contoso/src/Shop.Core/Orders/Order.cs')).toBe('/home/me/Contoso-link/src/Shop.Core/Orders/Order.cs');
    });

    it('leaves paths already in the open spelling and paths outside the folder as they are', () => {
        const spell = pathSpeller(['/home/me/Contoso-link'], realpath, path.posix);
        expect(spell('/home/me/Contoso-link/src/A.cs')).toBe('/home/me/Contoso-link/src/A.cs');
        expect(spell('/data/Other/A.cs')).toBe('/data/Other/A.cs');
        // a sibling whose name starts the same is not inside the folder
        expect(spell('/data/Contoso2/A.cs')).toBe('/data/Contoso2/A.cs');
    });

    it('maps the folder itself', () => {
        const spell = pathSpeller(['/home/me/Contoso-link'], realpath, path.posix);
        expect(spell('/data/Contoso')).toBe('/home/me/Contoso-link');
    });

    it('takes the innermost link: a project folder that is a link of its own', () => {
        const spell = pathSpeller(['/home/me/Contoso-link', '/home/me/Contoso-link/src/Lib'], realpath, path.posix);
        expect(spell('/elsewhere/Lib/Class1.cs')).toBe('/home/me/Contoso-link/src/Lib/Class1.cs');
        expect(spell('/data/Contoso/src/App/Program.cs')).toBe('/home/me/Contoso-link/src/App/Program.cs');
    });

    it('is the identity without links, and asks for each folder\'s real path once', () => {
        const calls: string[] = [];
        const counting = (p: string) => { calls.push(p); return p; };
        const spell = pathSpeller(['/src/Contoso', '/src/Contoso'], counting, path.posix);
        expect(spell('/src/Contoso/A.cs')).toBe('/src/Contoso/A.cs');
        expect(calls).toEqual(['/src/Contoso']);
    });

    it('skips a folder whose real path cannot be read (gone)', () => {
        const spell = pathSpeller(['/gone'], () => undefined, path.posix);
        expect(spell('/gone/A.cs')).toBe('/gone/A.cs');
    });

    it('compares Windows paths without case (a junction or subst drive)', () => {
        const spell = pathSpeller(['S:\\Contoso'], p => (p === 'S:\\Contoso' ? 'C:\\Work\\Contoso' : p), path.win32, 'win32');
        expect(spell('c:\\work\\contoso\\src\\A.cs')).toBe('S:\\Contoso\\src\\A.cs');
    });
});

describe('respellEntries', () => {
    const uri = (fsPath: string) => ({ scheme: 'file', fsPath });

    it('merges a file reported in both spellings into one entry (the build\'s and the language server\'s)', () => {
        const spell = pathSpeller(['/home/me/Contoso-link'], realpath, path.posix);
        const entries = [
            [uri('/data/Contoso/src/A.cs'), ['build']],
            [uri('/home/me/Contoso-link/src/A.cs'), ['live']],
            [{ scheme: 'untitled', fsPath: 'Untitled-1' }, ['other']],
        ] as const;
        const result = respellEntries(entries, spell, uri, p => p);
        expect(result.map(([u, d]) => [u.scheme, u.fsPath, d])).toEqual([
            ['file', '/home/me/Contoso-link/src/A.cs', ['build', 'live']],
            ['untitled', 'Untitled-1', ['other']],
        ]);
    });

    it('returns the entries unchanged when nothing is respelled', () => {
        const entries = [[uri('/src/A.cs'), ['x']]] as const;
        const result = respellEntries(entries, p => p, uri, p => p);
        expect(result).toEqual(entries);
    });
});

describe('realFilePath', () => {
    it('gives a file by its folder\'s real path, unchanged when the folder cannot be read', () => {
        expect(realFilePath('/home/me/Contoso-link/Contoso.slnx', realpath, path.posix)).toBe('/data/Contoso/Contoso.slnx');
        expect(realFilePath('/gone/Contoso.slnx', () => undefined, path.posix)).toBe('/gone/Contoso.slnx');
    });
});
