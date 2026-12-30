import { matchesMsBuildGlob, pathsIgnoreCase } from '../../../../services/shared/msbuildGlob';

const match = (file: string, pattern: string, ignoreCase = false) => matchesMsBuildGlob(file, pattern, ignoreCase);

describe('matchesMsBuildGlob', () => {
    it('* is any characters within one name, not across folders', () => {
        expect(match('/p/Protos/a.proto', '/p/Protos/*.proto')).toBe(true);
        expect(match('/p/Protos/sub/a.proto', '/p/Protos/*.proto')).toBe(false);
        expect(match('/p/Strings.resx', '/p/*.resx')).toBe(true);
        expect(match('/p/Resources/Strings.resx', '/p/*.resx')).toBe(false);
        expect(match('/p/Protos/a.proto.bak', '/p/Protos/*.proto')).toBe(false);
        expect(match('/p/x.proto', '/p/*')).toBe(true);
    });

    it('? is one character, not a separator and not none', () => {
        expect(match('/p/data.json', '/p/dat?.json')).toBe(true);
        expect(match('/p/dat.json', '/p/dat?.json')).toBe(false);
        expect(match('/p/dat/.json', '/p/dat?.json')).toBe(false);
        expect(match('/p/dat\\.json', '/p/dat?.json')).toBe(false);
    });

    it('** is any number of folders, none too', () => {
        expect(match('/p/a.cs', '/p/**/*.cs')).toBe(true);
        expect(match('/p/x/y/z/a.cs', '/p/**/*.cs')).toBe(true);
        expect(match('/p/x/y/z/a.csx', '/p/**/*.cs')).toBe(false);
        expect(match('a/b', 'a/**/b')).toBe(true);
        expect(match('a/x/y/b', 'a/**/b')).toBe(true);
        expect(match('a/x/y/c', 'a/**/b')).toBe(false);
        expect(match('src/obj/Debug/a.cs', 'src/**/obj/**')).toBe(true);
        expect(match('src/Lib/obj/a.cs', 'src/**/obj/**')).toBe(true);
        expect(match('src/Lib/bin/a.cs', 'src/**/obj/**')).toBe(false);
        expect(match('other/obj/a.cs', 'src/**/obj/**')).toBe(false);
        expect(match('a/x/b/c/b', 'a/**/b')).toBe(true);
    });

    it('takes \\ and / as separators in both the path and the pattern', () => {
        expect(match('C:\\p\\Protos\\a.proto', 'C:/p/Protos/*.proto')).toBe(true);
        expect(match('C:/p/Shared/x/a.cs', 'C:\\p\\Shared\\**\\*.cs')).toBe(true);
    });

    it('a leading dot needs nothing special', () => {
        expect(match('/p/.editorconfig', '/p/*')).toBe(true);
        expect(match('/p/.config/tool.json', '/p/**/*.json')).toBe(true);
        expect(match('/p/.env', '/p/?env')).toBe(true);
    });

    it('everything else is literal: MSBuild has no braces, character classes or negation', () => {
        expect(match('/p/{a,b}.cs', '/p/{a,b}.cs')).toBe(true);
        expect(match('/p/a.cs', '/p/{a,b}.cs')).toBe(false);
        expect(match('/p/[x].cs', '/p/[x].cs')).toBe(true);
        expect(match('/p/x.cs', '/p/[x].cs')).toBe(false);
        expect(match('/p/!a.cs', '/p/!a.cs')).toBe(true);
        expect(match('/p/a+(b).cs', '/p/a+(b).cs')).toBe(true);
        expect(match('/p/a.b$^|.cs', '/p/*.b$^|.cs')).toBe(true);
        expect(match('/p/axcs', '/p/a.cs')).toBe(false);
    });

    it('case: ignored when asked (Windows, macOS), exact otherwise (Linux)', () => {
        expect(match('/P/Protos/A.PROTO', '/p/protos/*.proto', true)).toBe(true);
        expect(match('/P/Protos/A.PROTO', '/p/protos/*.proto', false)).toBe(false);
        expect(pathsIgnoreCase('win32')).toBe(true);
        expect(pathsIgnoreCase('darwin')).toBe(true);
        expect(pathsIgnoreCase('linux')).toBe(false);
    });

    it('a pattern full of ** and * against a long path ends at once', () => {
        const pattern = `${'**/x/**/'.repeat(40)}${'*a'.repeat(30)}*b`;
        const file = `${'x/'.repeat(200)}${'a'.repeat(250)}`;
        const started = Date.now();
        expect(match(file, pattern)).toBe(false);
        expect(match(`${file}b`, pattern)).toBe(true);
        expect(Date.now() - started).toBeLessThan(1000);
    });
});
