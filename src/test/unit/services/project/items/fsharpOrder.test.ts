import * as path from 'path';
import {
    compileOrderOf, fsharpItemsUnder, fsharpItemType, inCompileOrder, insertFsharpItem, isFsharpProject, moveAvailability, moveCompileItem,
    moveFsharpItems, orderByCompile, removeFsharpItems, renameFsharpItems,
} from '../../../../../services/project/items/fsharpOrder';

const dir = path.resolve('/work/Lib');
const at = (...parts: string[]) => path.join(dir, ...parts);

// Visual Studio's F# project: the Compile items in the project file are the compile order (issue #282's project, shortened)
const project = [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '',
    '  <PropertyGroup>',
    '    <TargetFramework>net10.0</TargetFramework>',
    '  </PropertyGroup>',
    '',
    '  <ItemGroup>',
    '    <Compile Include="TreeUtils.fs" />',
    '    <Compile Include="Nya\\StringExtensions.fs" />',
    '    <Compile Include="Nya\\ListExtensions.fs" />',
    '    <Compile Include="EquatableDictionary.fs" />',
    '    <!-- <Compile Include="Old.fs" /> -->',
    '    <Compile Include="NoteModel.fs">',
    '      <Link>NoteModel.fs</Link>',
    '    </Compile>',
    '    <None Include="README.md" />',
    '  </ItemGroup>',
    '',
    '  <ItemGroup>',
    '    <PackageReference Include="Markdig" Version="0.26.0" />',
    '  </ItemGroup>',
    '',
    '</Project>',
    '',
].join('\n');

const compileLines = (content: string) => content.split('\n').filter(line => /^\s*<Compile Include/.test(line)).map(line => line.trim());

describe('isFsharpProject and fsharpItemType', () => {
    test('.fsproj is F#, .csproj is not', () => {
        expect(isFsharpProject(path.join(dir, 'Lib.fsproj'))).toBe(true);
        expect(isFsharpProject(path.join(dir, 'Lib.FSPROJ'))).toBe(true);
        expect(isFsharpProject(path.join(dir, 'Lib.csproj'))).toBe(false);
    });

    test('source and signature files are compiled, scripts and the rest are None (F# has no default items at all)', () => {
        expect(fsharpItemType('A.fs')).toBe('Compile');
        expect(fsharpItemType('A.fsi')).toBe('Compile');
        expect(fsharpItemType('Script.fsx')).toBe('None');
        expect(fsharpItemType('notes.txt')).toBe('None');
    });
});

describe('compileOrderOf', () => {
    test('the Compile items in project-file order, commented ones left out', () => {
        expect(compileOrderOf(project, dir)).toEqual([
            at('TreeUtils.fs'), at('Nya', 'StringExtensions.fs'), at('Nya', 'ListExtensions.fs'), at('EquatableDictionary.fs'), at('NoteModel.fs'),
        ]);
    });
});

describe('moveAvailability', () => {
    const order = compileOrderOf(project, dir);

    test('the first file of a folder cannot move up, the last cannot move down', () => {
        expect(moveAvailability(order, at('TreeUtils.fs'))).toEqual({ up: false, down: true });
        expect(moveAvailability(order, at('NoteModel.fs'))).toEqual({ up: true, down: false });
        expect(moveAvailability(order, at('EquatableDictionary.fs'))).toEqual({ up: true, down: true });
    });

    test('within a subfolder only its own files count (Visual Studio moves within the folder)', () => {
        expect(moveAvailability(order, at('Nya', 'StringExtensions.fs'))).toEqual({ up: false, down: true });
        expect(moveAvailability(order, at('Nya', 'ListExtensions.fs'))).toEqual({ up: true, down: false });
    });

    test('a folder moves as a whole among the items of its parent', () => {
        expect(moveAvailability(order, at('Nya'))).toEqual({ up: true, down: true });
    });

    test('a file the order does not list cannot move', () => {
        expect(moveAvailability(order, at('README.md'))).toEqual({ up: false, down: false });
    });

    test('compiled files and the folders holding some have a place in the compile order, other files not', () => {
        expect(inCompileOrder(order, at('Nya'))).toBe(true);
        expect(inCompileOrder(order, at('Nya', 'ListExtensions.fs'))).toBe(true);
        expect(inCompileOrder(order, at('README.md'))).toBe(false);
        expect(inCompileOrder(order, at('Zeta'))).toBe(false);
    });
});

describe('moveCompileItem', () => {
    test('Move Down swaps the Compile item with the next one; the rest of the file stays as it is', () => {
        const moved = moveCompileItem(project, dir, at('TreeUtils.fs'), 'down')!;
        expect(compileLines(moved)).toEqual([
            '<Compile Include="Nya\\StringExtensions.fs" />',
            '<Compile Include="Nya\\ListExtensions.fs" />',
            '<Compile Include="TreeUtils.fs" />',
            '<Compile Include="EquatableDictionary.fs" />',
            '<Compile Include="NoteModel.fs">',
        ]);
        // Only the Compile lines changed places
        expect(moved.split('\n').slice().sort()).toEqual(project.split('\n').slice().sort());
    });

    test('Move Up and Move Down are each other\'s undo', () => {
        const down = moveCompileItem(project, dir, at('EquatableDictionary.fs'), 'down')!;
        expect(compileLines(down).slice(3)).toEqual(['<Compile Include="NoteModel.fs">', '<Compile Include="EquatableDictionary.fs" />']);
        expect(moveCompileItem(down, dir, at('EquatableDictionary.fs'), 'up')).toBe(project);
    });

    test('an item with metadata moves with its metadata', () => {
        const up = moveCompileItem(project, dir, at('NoteModel.fs'), 'up')!;
        // The comment between them stays where it was
        expect(up).toContain('<Compile Include="NoteModel.fs">\n      <Link>NoteModel.fs</Link>\n    </Compile>\n    <!-- <Compile Include="Old.fs" /> -->\n    <Compile Include="EquatableDictionary.fs" />');
    });

    test('a file moves past a folder as a whole (the folder\'s files stay together)', () => {
        const up = moveCompileItem(project, dir, at('EquatableDictionary.fs'), 'up')!;
        expect(compileLines(up).slice(0, 4)).toEqual([
            '<Compile Include="TreeUtils.fs" />',
            '<Compile Include="EquatableDictionary.fs" />',
            '<Compile Include="Nya\\StringExtensions.fs" />',
            '<Compile Include="Nya\\ListExtensions.fs" />',
        ]);
    });

    test('a folder moves all its files', () => {
        const up = moveCompileItem(project, dir, at('Nya'), 'up')!;
        expect(compileLines(up).slice(0, 3)).toEqual([
            '<Compile Include="Nya\\StringExtensions.fs" />',
            '<Compile Include="Nya\\ListExtensions.fs" />',
            '<Compile Include="TreeUtils.fs" />',
        ]);
    });

    test('within a folder the files swap', () => {
        const down = moveCompileItem(project, dir, at('Nya', 'StringExtensions.fs'), 'down')!;
        expect(compileLines(down).slice(1, 3)).toEqual(['<Compile Include="Nya\\ListExtensions.fs" />', '<Compile Include="Nya\\StringExtensions.fs" />']);
    });

    test('at the ends nothing moves', () => {
        expect(moveCompileItem(project, dir, at('TreeUtils.fs'), 'up')).toBeUndefined();
        expect(moveCompileItem(project, dir, at('NoteModel.fs'), 'down')).toBeUndefined();
        expect(moveCompileItem(project, dir, at('Nya', 'ListExtensions.fs'), 'down')).toBeUndefined();
    });

    test('Windows line ends stay', () => {
        const crlf = project.replace(/\n/g, '\r\n');
        const moved = moveCompileItem(crlf, dir, at('TreeUtils.fs'), 'down')!;
        expect(moved.replace(/\r\n/g, '')).not.toContain('\n');
        expect(moved).toContain('<Compile Include="Nya\\ListExtensions.fs" />\r\n    <Compile Include="TreeUtils.fs" />');
    });
});

describe('insertFsharpItem', () => {
    test('New Item Above goes right above the clicked file', () => {
        const added = insertFsharpItem(project, dir, at('Types.fs'), { position: 'above', anchor: at('EquatableDictionary.fs') });
        expect(compileLines(added).slice(2, 5)).toEqual([
            '<Compile Include="Nya\\ListExtensions.fs" />', '<Compile Include="Types.fs" />', '<Compile Include="EquatableDictionary.fs" />',
        ]);
    });

    test('New Item Below goes right below the clicked file, also below an item with metadata', () => {
        const below = insertFsharpItem(project, dir, at('Last.fs'), { position: 'below', anchor: at('NoteModel.fs') });
        expect(below).toContain('    </Compile>\n    <Compile Include="Last.fs" />\n    <None Include="README.md" />');
    });

    test('in a subfolder the new item gets the folder in its path', () => {
        const added = insertFsharpItem(project, dir, at('Nya', 'Seq.fs'), { position: 'below', anchor: at('Nya', 'StringExtensions.fs') });
        expect(compileLines(added).slice(1, 4)).toEqual([
            '<Compile Include="Nya\\StringExtensions.fs" />', '<Compile Include="Nya\\Seq.fs" />', '<Compile Include="Nya\\ListExtensions.fs" />',
        ]);
    });

    test('Add New Item on the project: after the last Compile item', () => {
        const added = insertFsharpItem(project, dir, at('Program.fs'), { position: 'end', folder: dir });
        expect(compileLines(added).slice(-1)[0]).toBe('<Compile Include="Program.fs" />');
        expect(added).toContain('<Compile Include="Program.fs" />\n    <None Include="README.md" />');
    });

    test('Add New Item on a folder: after the folder\'s last file', () => {
        const added = insertFsharpItem(project, dir, at('Nya', 'Option.fs'), { position: 'end', folder: at('Nya') });
        expect(compileLines(added).slice(2, 4)).toEqual(['<Compile Include="Nya\\ListExtensions.fs" />', '<Compile Include="Nya\\Option.fs" />']);
    });

    test('a folder with no files yet: at the end', () => {
        const added = insertFsharpItem(project, dir, at('Empty', 'A.fs'), { position: 'end', folder: at('Empty') });
        expect(compileLines(added).slice(-1)[0]).toBe('<Compile Include="Empty\\A.fs" />');
    });

    test('a script or a text file is a None item, at the same place', () => {
        const added = insertFsharpItem(project, dir, at('Try.fsx'), { position: 'above', anchor: at('TreeUtils.fs') });
        expect(added).toContain('<ItemGroup>\n    <None Include="Try.fsx" />\n    <Compile Include="TreeUtils.fs" />');
    });

    test('a project without Compile items gets an ItemGroup', () => {
        const empty = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n  </PropertyGroup>\n</Project>\n';
        expect(insertFsharpItem(empty, dir, at('Program.fs'), { position: 'end', folder: dir })).toContain('<ItemGroup>\n    <Compile Include="Program.fs" />\n  </ItemGroup>');
    });

    test('a file the project already lists is not added twice', () => {
        expect(insertFsharpItem(project, dir, at('TreeUtils.fs'), { position: 'end', folder: dir })).toBe(project);
    });
});

describe('renameFsharpItems and removeFsharpItems', () => {
    test('a renamed file keeps its place in the compile order', () => {
        const renamed = renameFsharpItems(project, dir, at('Nya', 'StringExtensions.fs'), at('Nya', 'Strings.fs'));
        expect(compileLines(renamed)[1]).toBe('<Compile Include="Nya\\Strings.fs" />');
    });

    test('a renamed folder renames the paths of its files', () => {
        const renamed = renameFsharpItems(project, dir, at('Nya'), at('Ext'));
        expect(compileLines(renamed).slice(1, 3)).toEqual(['<Compile Include="Ext\\StringExtensions.fs" />', '<Compile Include="Ext\\ListExtensions.fs" />']);
    });

    test('a deleted file leaves the project file; a deleted folder takes its files along', () => {
        expect(removeFsharpItems(project, dir, at('TreeUtils.fs'))).not.toContain('TreeUtils.fs');
        const withoutFolder = removeFsharpItems(project, dir, at('Nya'));
        expect(compileLines(withoutFolder)).toEqual(['<Compile Include="TreeUtils.fs" />', '<Compile Include="EquatableDictionary.fs" />', '<Compile Include="NoteModel.fs">']);
    });
});

describe('moveFsharpItems (drag or Cut and Paste in the same project, #26)', () => {
    test('a file dragged into a folder keeps its place in the compile order, only its Include changes', () => {
        const moved = moveFsharpItems(project, dir, at('TreeUtils.fs'), at('Nya', 'TreeUtils.fs'));
        expect(compileLines(moved)).toEqual([
            '<Compile Include="Nya\\TreeUtils.fs" />', '<Compile Include="Nya\\StringExtensions.fs" />', '<Compile Include="Nya\\ListExtensions.fs" />',
            '<Compile Include="EquatableDictionary.fs" />', '<Compile Include="NoteModel.fs">',
        ]);
    });

    test('a file dragged out of a folder to the project keeps its place and its metadata', () => {
        const withMetadata = project.replace('<Compile Include="Nya\\ListExtensions.fs" />',
            '<Compile Include="Nya\\ListExtensions.fs">\n      <Visible>true</Visible>\n    </Compile>');
        const moved = moveFsharpItems(withMetadata, dir, at('Nya', 'ListExtensions.fs'), at('ListExtensions.fs'));
        expect(compileLines(moved).slice(1, 4)).toEqual([
            '<Compile Include="Nya\\StringExtensions.fs" />', '<Compile Include="ListExtensions.fs">', '<Compile Include="EquatableDictionary.fs" />',
        ]);
        expect(moved).toContain('<Compile Include="ListExtensions.fs">\n      <Visible>true</Visible>\n    </Compile>\n    <Compile Include="EquatableDictionary.fs" />');
        expect(moved).not.toContain('Nya\\ListExtensions.fs');
    });

    test('a folder takes all its files along, each in its place', () => {
        const moved = moveFsharpItems(project, dir, at('Nya'), at('Sub', 'Nya'));
        expect(compileLines(moved)).toEqual([
            '<Compile Include="TreeUtils.fs" />', '<Compile Include="Sub\\Nya\\StringExtensions.fs" />', '<Compile Include="Sub\\Nya\\ListExtensions.fs" />',
            '<Compile Include="EquatableDictionary.fs" />', '<Compile Include="NoteModel.fs">',
        ]);
    });

    test('a replaced file at the new path loses its own item (no duplicate), the moved one keeps its place', () => {
        const withTarget = project.replace('<Compile Include="EquatableDictionary.fs" />', '<Compile Include="EquatableDictionary.fs" />\n    <Compile Include="Nya\\TreeUtils.fs" />');
        const moved = moveFsharpItems(withTarget, dir, at('TreeUtils.fs'), at('Nya', 'TreeUtils.fs'));
        expect(compileLines(moved).filter(line => line.includes('TreeUtils'))).toEqual(['<Compile Include="Nya\\TreeUtils.fs" />']);
        expect(compileLines(moved)[0]).toBe('<Compile Include="Nya\\TreeUtils.fs" />');
    });

    test('a file the project does not list changes nothing', () => {
        expect(moveFsharpItems(project, dir, at('Other.fs'), at('Nya', 'Other.fs'))).toBe(project);
    });
});

describe('fsharpItemsUnder (what a copy or a move to another project takes along)', () => {
    test('the files of a folder\'s items in project file order; of a file, the file', () => {
        expect(fsharpItemsUnder(project, dir, at('Nya'))).toEqual([at('Nya', 'StringExtensions.fs'), at('Nya', 'ListExtensions.fs')]);
        expect(fsharpItemsUnder(project, dir, at('README.md'))).toEqual([at('README.md')]);
        expect(fsharpItemsUnder(project, dir, at('Other.fs'))).toEqual([]);
    });
});

describe('orderByCompile', () => {
    const order = compileOrderOf(project, dir);
    const node = (name: string, isFolder = false) => ({ name, path: at(name), isFolder });

    test('compiled files and folders in compile order (a folder where its first file is), the rest after them as before', () => {
        // As the tree had them: folders first, then files, each alphabetical
        const children = [node('Nya', true), node('Zeta', true), node('EquatableDictionary.fs'), node('NoteModel.fs'), node('README.md'), node('TreeUtils.fs')];
        expect(orderByCompile(children, order, dir).map(child => child.name))
            .toEqual(['TreeUtils.fs', 'Nya', 'EquatableDictionary.fs', 'NoteModel.fs', 'Zeta', 'README.md']);
    });

    test('in a subfolder its own files in compile order', () => {
        const children = [{ name: 'ListExtensions.fs', path: at('Nya', 'ListExtensions.fs'), isFolder: false }, { name: 'StringExtensions.fs', path: at('Nya', 'StringExtensions.fs'), isFolder: false }];
        expect(orderByCompile(children, order, at('Nya')).map(child => child.name)).toEqual(['StringExtensions.fs', 'ListExtensions.fs']);
    });

    test('a parent file with nested files takes the place of the first of them', () => {
        const order2 = [at('A.fsi'), at('A.fs'), at('B.fs')];
        const children = [{ name: 'A.fs', path: at('A.fs'), isFolder: false, nested: [at('A.fsi')] }, { name: 'B.fs', path: at('B.fs'), isFolder: false }];
        expect(orderByCompile(children, order2.slice().reverse(), dir).map(child => child.name)).toEqual(['B.fs', 'A.fs']);
        expect(orderByCompile(children, order2, dir).map(child => child.name)).toEqual(['A.fs', 'B.fs']);
    });
});
