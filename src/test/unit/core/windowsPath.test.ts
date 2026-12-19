import * as path from 'path';
import { upperCaseDrive } from '../../../core/windowsPath';

describe('upperCaseDrive (paths shown to the user as Windows spells them)', () => {
    it('writes the drive letter of VS Code\'s Uri.fsPath (c:\\...) in upper case, as Visual Studio and Explorer do', () => {
        expect(upperCaseDrive('c:\\Users\\me\\src\\Shop.Core\\Catalog')).toBe('C:\\Users\\me\\src\\Shop.Core\\Catalog');
        expect(upperCaseDrive(path.win32.join('d:\\', 'work', 'App.sln'))).toBe('D:\\work\\App.sln');
        expect(upperCaseDrive('e:/repo/App.csproj')).toBe('E:/repo/App.csproj');
        expect(upperCaseDrive('c:')).toBe('C:');
    });

    it('leaves the rest of the path as it is', () => {
        expect(upperCaseDrive('c:\\Users\\RUNNER~1\\a:b\\x.cs')).toBe('C:\\Users\\RUNNER~1\\a:b\\x.cs');
        expect(upperCaseDrive('C:\\Already\\Upper')).toBe('C:\\Already\\Upper');
    });

    it('does not touch paths without a drive: POSIX, UNC, relative, names that start with a letter and a colon', () => {
        for (const p of ['/home/me/App.sln', '\\\\server\\share\\App.sln', 'src\\App', 'a:b', 'c:file.cs', '']) {
            expect(upperCaseDrive(p)).toBe(p);
        }
    });
});
