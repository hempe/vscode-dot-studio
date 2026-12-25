import * as path from 'path';
import {
    fileBuildArgs, fileConfiguration, fileLaunchConfiguration, fileRunArgs, fileTargetPathArgs, findGlobalJson, looksLikeFileBasedApp,
    owningProjectFolder, parseTargetPath, sdkMajor,
} from './fileBasedApp';

describe('looksLikeFileBasedApp', () => {
    it.each([
        ['top-level statements', 'Console.WriteLine("hi");\n'],
        ['usings, then a statement', 'using System;\nusing static System.Math;\nglobal using X = System.Text;\n\nvar x = Abs(-1);\n'],
        ['a #: directive', '#:package Humanizer@2.14.1\nclass Foo { }\n'],
        ['a #! line', '#!/usr/bin/env dotnet\nclass Foo { }\n'],
        ['a BOM and a comment block first', '\uFEFF/* header\n class X */\n// note\nawait Task.Delay(1);\n'],
        ['using var is a statement', 'using var stream = File.OpenRead("x");\n'],
        ['using ( is a statement', 'using (var s = File.OpenRead("x")) { }\n'],
        ['statements, then types', '#nullable enable\nRun();\nstatic void Run() { }\nclass Helper { }\n'],
    ])('a program: %s', (_name, text) => {
        expect(looksLikeFileBasedApp(text)).toBe(true);
    });

    it.each([
        ['a class', 'using System;\n\nnamespace Shop;\n\npublic class Order { }\n'],
        ['a block namespace', 'namespace Shop\n{\n    class Order { }\n}\n'],
        ['a record with attributes', '[Serializable]\npublic sealed partial record Order(int Id);\n'],
        ['an interface after assembly attributes', '[assembly: InternalsVisibleTo("Tests")]\ninternal interface IShop { }\n'],
        ['an empty file', ''],
        ['only usings and comments', 'using System;\n// nothing yet\n'],
    ])('not a program: %s', (_name, text) => {
        expect(looksLikeFileBasedApp(text)).toBe(false);
    });
});

describe('owningProjectFolder', () => {
    const root = path.resolve('/work');
    const folders: Record<string, string[]> = {
        [path.join(root, 'Shop')]: ['Shop.csproj', 'Program.cs'],
        [path.join(root, 'Shop', 'Orders')]: ['Order.cs'],
        [path.join(root, 'scripts')]: ['tool.cs'],
        [root]: ['Shop', 'scripts'],
    };
    const list = async (folder: string) => folders[folder] ?? [];

    it('finds the project of a file in a subfolder of it', async () => {
        expect(await owningProjectFolder(path.join(root, 'Shop', 'Orders', 'Order.cs'), root, list)).toBe(path.join(root, 'Shop'));
    });

    it('finds none for a file outside every project folder', async () => {
        expect(await owningProjectFolder(path.join(root, 'scripts', 'tool.cs'), root, list)).toBeUndefined();
    });

    it('stops at the workspace folder', async () => {
        const above = { ...folders, [path.dirname(root)]: ['Other.csproj'] };
        expect(await owningProjectFolder(path.join(root, 'scripts', 'tool.cs'), root, async folder => above[folder] ?? [])).toBeUndefined();
        expect(await owningProjectFolder(path.join(root, 'scripts', 'tool.cs'), undefined, async folder => above[folder] ?? []))
            .toBe(path.dirname(root));
    });

    it('takes F# and Visual Basic projects too, and a folder that cannot be read as none', async () => {
        expect(await owningProjectFolder(path.join(root, 'a', 'x.cs'), root, async folder => folder.endsWith('a') ? ['A.VBPROJ'] : [])).toBe(path.join(root, 'a'));
        expect(await owningProjectFolder(path.join(root, 'a', 'x.cs'), root, async () => { throw new Error('EACCES'); })).toBeUndefined();
    });
});

describe('sdkMajor', () => {
    it.each([['10.0.116\n', 10], ['11.0.100-preview.1.25', 11], ['8.0.134', 8], ['', undefined], ['A compatible .NET SDK was not found.', undefined]])(
        '%j is %j', (output, major) => expect(sdkMajor(output)).toBe(major));
});

describe('fileConfiguration', () => {
    it('is Release only for the Release configuration', () => {
        expect(fileConfiguration('Release')).toBe('Release');
        expect(fileConfiguration('Debug')).toBe('Debug');
        expect(fileConfiguration('Staging')).toBe('Debug');
        expect(fileConfiguration(undefined)).toBe('Debug');
    });
});

describe('the dotnet arguments', () => {
    const file = path.resolve('/work/scripts/tool.cs');

    it('builds with full paths, and with the console logger parameters only from the 11 SDK on (10 took the file for a project)', () => {
        expect(fileBuildArgs(file, 'Debug', 10)).toEqual(['build', file, '--configuration', 'Debug', '-property:GenerateFullPaths=true']);
        expect(fileBuildArgs(file, 'Release', 11)).toEqual(['build', file, '--configuration', 'Release', '-property:GenerateFullPaths=true',
            '-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign']);
    });

    it('asks for TargetPath alone and runs with dotnet run', () => {
        expect(fileTargetPathArgs(file, 'Debug')).toEqual(['build', file, '--configuration', 'Debug', '-getProperty:TargetPath']);
        expect(fileRunArgs(file, 'Debug')).toEqual(['run', file, '--configuration', 'Debug']);
    });
});

describe('parseTargetPath', () => {
    it('takes the last line when it is a path to the program', () => {
        const dll = path.resolve('/home/u/.local/share/dotnet/runfile/tool-abc/bin/debug/tool.dll');
        expect(parseTargetPath(`  Determining projects to restore...\n${dll}\n`)).toBe(dll);
        expect(parseTargetPath('error MSB4025: The project file could not be loaded.\n')).toBeUndefined();
        expect(parseTargetPath('')).toBeUndefined();
    });
});

describe('findGlobalJson', () => {
    it('finds the nearest global.json up from the folder', () => {
        const pinned = path.resolve('/work/global.json');
        expect(findGlobalJson(path.resolve('/work/scripts'), file => file === pinned)).toBe(pinned);
        expect(findGlobalJson(path.resolve('/work/scripts'), () => false)).toBeUndefined();
    });
});

describe('fileLaunchConfiguration', () => {
    it('launches the built program in the file\'s folder with the chosen console', () => {
        const file = path.resolve('/work/scripts/tool.cs');
        expect(fileLaunchConfiguration(file, '/out/tool.dll', 'integratedTerminal')).toEqual({
            name: 'tool.cs', type: 'coreclr', request: 'launch', program: '/out/tool.dll', args: [], cwd: path.resolve('/work/scripts'),
            console: 'integratedTerminal', stopAtEntry: false,
        });
    });
});
