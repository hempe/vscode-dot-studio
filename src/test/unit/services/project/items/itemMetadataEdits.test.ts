import * as path from 'path';
import { changeItemType, findFileItems, itemValue, metadataOf, setItemMetadata } from '../../../../../services/project/items/itemMetadataEdits';

// The text edits of the file Properties tab (Build Action, Copy to Output Directory, Custom Tool, ...). Paths are
// built with `path`, so the tests run on Windows too (backslashes, drive letters, paths that ignore case).
const dir = path.resolve('/repo/App');
const at = (...parts: string[]) => path.join(dir, ...parts);
const data = at('data.json');

const project = (body: string) => `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>
${body}
</Project>
`;
const group = (...items: string[]) => `
  <ItemGroup>
${items.map(item => `    ${item}`).join('\n')}
  </ItemGroup>
`;
const crlf = (text: string) => text.replace(/\n/g, '\r\n');

describe('findFileItems: the items that name exactly the file', () => {
    it('finds Include, Update and Remove items of the file, with their type, in document order', () => {
        const text = project(group('<None Include="data.json" />', '<Compile Remove="data.json" />', '<Content Update="data.json"><Generator>G</Generator></Content>'));
        const items = findFileItems(text, dir, data);
        expect(items.map(item => [item.itemType, item.attribute, item.selfClosing, item.conditioned])).toEqual([
            ['None', 'Include', true, false], ['Compile', 'Remove', true, false], ['Content', 'Update', false, false],
        ]);
        expect(text.slice(items[2].start, items[2].end)).toBe('<Content Update="data.json"><Generator>G</Generator></Content>');
    });

    it('ignores comments, targets, wildcards, lists and property, item and metadata references', () => {
        const text = project([
            '  <!-- <None Include="data.json" /> -->',
            '  <Target Name="T"><ItemGroup><None Include="data.json" /></ItemGroup></Target>',
            group(
                '<None Include="*.json" />', '<None Include="data.json;other.json" />', '<None Include="$(Dir)data.json" />',
                '<None Include="@(Files)" />', '<None Include="%(Identity)" />', '<None Include="dat?.json" />',
            ),
        ].join('\n'));
        expect(findFileItems(text, dir, data)).toEqual([]);
    });

    it('flags items with a Condition, in a conditioned ItemGroup and in a Choose', () => {
        const text = project([
            group('<None Update="data.json" Condition="\'$(Configuration)\' == \'Debug\'" />'),
            '  <ItemGroup Condition="\'$(OS)\' == \'Windows_NT\'">\n    <None Update="data.json" />\n  </ItemGroup>',
            '  <Choose><When Condition="true"><ItemGroup><None Update="data.json" /></ItemGroup></When></Choose>',
            group('<None Update="data.json" />'),
        ].join('\n'));
        expect(findFileItems(text, dir, data).map(item => item.conditioned)).toEqual([true, true, true, false]);
    });

    it('reads %xx escapes, XML entities, backslashes, forward slashes and ".." like MSBuild', () => {
        const text = project(group(
            '<None Include="a%20b.txt" />', '<None Include="Sub\\c.txt" />', '<None Include="Sub/d.txt" />',
            '<Compile Include="..\\Shared\\Link.cs" Link="Link.cs" />', '<None Include="x&amp;y.txt" />', '<None Include=" Sub\\..\\e.txt " />',
        ));
        expect(findFileItems(text, dir, at('a b.txt'))).toHaveLength(1);
        expect(findFileItems(text, dir, at('Sub', 'c.txt'))).toHaveLength(1);
        expect(findFileItems(text, dir, at('Sub', 'd.txt'))).toHaveLength(1);
        expect(findFileItems(text, dir, path.resolve(dir, '..', 'Shared', 'Link.cs'))).toHaveLength(1);
        expect(findFileItems(text, dir, at('x&y.txt'))).toHaveLength(1);
        expect(findFileItems(text, dir, at('e.txt'))).toHaveLength(1);
    });

    it('matches the file name case as the file system does (Windows and macOS ignore it)', () => {
        const text = project(group('<None Include="DATA.json" />'));
        expect(findFileItems(text, dir, data)).toHaveLength(process.platform === 'linux' ? 0 : 1);
    });
});

describe('metadataOf', () => {
    it('reads attributes (but Include, Condition, Link-less keywords) and child elements, flagging conditioned children', () => {
        const text = project(group(
            '<None Include="data.json" CopyToOutputDirectory="Always" Condition="true" Exclude="x" KeepDuplicates="false">',
            '  <Generator>Gen &amp; Co</Generator>',
            '  <!-- <CustomToolNamespace>No</CustomToolNamespace> -->',
            '  <CustomToolNamespace Condition="\'$(X)\' != \'\'">Ns</CustomToolNamespace>',
            '</None>',
        ));
        const [item] = findFileItems(text, dir, data);
        expect(metadataOf(text, item).map(entry => [entry.name, entry.value, entry.kind, entry.conditioned])).toEqual([
            ['CopyToOutputDirectory', 'Always', 'attribute', false],
            ['Generator', 'Gen & Co', 'child', false],
            ['CustomToolNamespace', 'Ns', 'child', true],
        ]);
    });
});

describe('itemValue: the path as Visual Studio writes it', () => {
    it('is relative to the project folder, with backslashes and MSBuild escapes', () => {
        expect(itemValue(dir, at('Sub', 'a;b (1).txt'))).toBe('Sub\\a%3Bb %281%29.txt');
        expect(itemValue(dir, path.resolve(dir, '..', 'Shared', 'x.cs'))).toBe('..\\Shared\\x.cs');
    });
});

describe('setItemMetadata', () => {
    const set = (text: string, value: string | undefined, name = 'CopyToOutputDirectory', itemType = 'None', file = data) =>
        setItemMetadata(text, dir, file, itemType, name, value);

    it('a file an SDK glob includes gets a new Update item at the end of the last ItemGroup, indented like it', () => {
        const before = project(group('<PackageReference Include="Serilog" Version="3.0.0" />'));
        expect(set(before, 'PreserveNewest')).toBe(project(group(
            '<PackageReference Include="Serilog" Version="3.0.0" />',
            '<None Update="data.json">',
            '  <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>',
            '</None>',
        )));
    });

    it('keeps the CRLF line ends and the tab indentation of the file', () => {
        const before = crlf('<Project Sdk="Microsoft.NET.Sdk">\n\t<ItemGroup>\n\t\t<Compile Remove="x.cs" />\n\t</ItemGroup>\n</Project>\n');
        expect(set(before, 'Always', 'CopyToOutputDirectory', 'None', at('Sub', 'data.json'))).toBe(crlf(
            '<Project Sdk="Microsoft.NET.Sdk">\n\t<ItemGroup>\n\t\t<Compile Remove="x.cs" />\n\t\t<None Update="Sub\\data.json">\n\t\t\t<CopyToOutputDirectory>Always</CopyToOutputDirectory>\n\t\t</None>\n\t</ItemGroup>\n</Project>\n',
        ));
    });

    it('a project without an ItemGroup gets one before </Project>', () => {
        const after = set(project(''), 'Always');
        expect(after).toContain('  <ItemGroup>\n    <None Update="data.json">\n      <CopyToOutputDirectory>Always</CopyToOutputDirectory>\n    </None>\n  </ItemGroup>\n');
        expect(findFileItems(after, dir, data)).toHaveLength(1);
    });

    it('a conditioned last ItemGroup is not where the Update goes', () => {
        const before = project('  <ItemGroup Condition="false">\n    <None Remove="x" />\n  </ItemGroup>\n');
        const after = set(before, 'Always');
        const [item] = findFileItems(after, dir, data);
        expect(item.conditioned).toBe(false);
    });

    it('a self-closing Include of the file becomes a block with the value', () => {
        expect(set(project(group('<None Include="data.json" />')), 'Always')).toBe(project(group(
            '<None Include="data.json">',
            '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>',
            '</None>',
        )));
    });

    it('a block goes on a line above its closing tag when that has a line of its own, else before it', () => {
        expect(set(project(group('<None Include="data.json">', '  <Generator>G</Generator>', '</None>')), 'Always')).toBe(project(group(
            '<None Include="data.json">', '  <Generator>G</Generator>', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>',
        )));
        expect(set(project(group('<None Include="data.json"><Generator>G</Generator></None>')), 'Always')).toBe(project(group(
            '<None Include="data.json"><Generator>G</Generator>', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>',
        )));
    });

    it('changes an attribute where it is, and a child element where it is', () => {
        expect(set(project(group('<None Include="data.json" CopyToOutputDirectory="Never" />')), 'Always'))
            .toBe(project(group('<None Include="data.json" CopyToOutputDirectory="Always" />')));
        expect(set(project(group('<None Update="data.json">', '  <CopyToOutputDirectory>Never</CopyToOutputDirectory>', '</None>')), 'Always'))
            .toBe(project(group('<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>')));
    });

    it('writes where the project file declares the value; of several, the last one (the one MSBuild uses)', () => {
        const before = project(group(
            '<None Include="data.json" CopyToOutputDirectory="Never" />',
            '<None Update="data.json"><CopyToOutputDirectory>Always</CopyToOutputDirectory></None>',
            '<None Update="data.json"><Generator>G</Generator></None>',
        ));
        expect(set(before, 'PreserveNewest')).toBe(project(group(
            '<None Include="data.json" CopyToOutputDirectory="Never" />',
            '<None Update="data.json"><CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory></None>',
            '<None Update="data.json"><Generator>G</Generator></None>',
        )));
    });

    it('a value nobody declares goes on the file\'s own Include rather than on an Update of it', () => {
        const before = project(group('<None Update="data.json"><Generator>G</Generator></None>', '<None Include="data.json" />'));
        expect(set(before, 'Always', 'CustomToolNamespace')).toBe(project(group(
            '<None Update="data.json"><Generator>G</Generator></None>',
            '<None Include="data.json">', '  <CustomToolNamespace>Always</CustomToolNamespace>', '</None>',
        )));
    });

    it('does not touch conditioned items or conditioned values: the new value goes into its own Update', () => {
        const before = project(group(
            '<None Update="data.json" Condition="\'$(Configuration)\' == \'Debug\'" CopyToOutputDirectory="Always" />',
            '<None Update="data.json">', '  <CopyToOutputDirectory Condition="false">Always</CopyToOutputDirectory>', '</None>',
        ));
        const after = set(before, 'PreserveNewest');
        expect(after).toContain('<None Update="data.json" Condition="\'$(Configuration)\' == \'Debug\'" CopyToOutputDirectory="Always" />');
        expect(after).toContain('<CopyToOutputDirectory Condition="false">Always</CopyToOutputDirectory>\n      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>');
    });

    it('escapes the value for XML', () => {
        expect(set(project(group('<None Include="data.json" />')), 'A<B>&"C"', 'CustomToolNamespace'))
            .toContain('<CustomToolNamespace>A&lt;B&gt;&amp;&quot;C&quot;</CustomToolNamespace>');
    });

    it('is only about the item type asked for', () => {
        const before = project(group('<Content Update="data.json" CopyToOutputDirectory="Always" />'));
        const after = set(before, undefined);
        expect(after).toBe(before);
    });

    describe('taking a value out (back to the default)', () => {
        it('removes it from every item of the file that declares it, and deletes an Update left empty', () => {
            const before = project(group(
                '<None Include="data.json" CopyToOutputDirectory="Never" />',
                '<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>',
                '<PackageReference Include="Serilog" />',
            ));
            expect(set(before, undefined)).toBe(project(group('<None Include="data.json" />', '<PackageReference Include="Serilog" />')));
        });

        it('an ItemGroup left empty goes too', () => {
            const before = project(group('<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>'));
            expect(set(before, undefined)).toBe(project(''));
        });

        it('an Update with other metadata stays, an Include block left empty becomes self-closing', () => {
            expect(set(project(group('<None Update="data.json" CopyToOutputDirectory="Always">', '  <Generator>G</Generator>', '</None>')), undefined))
                .toBe(project(group('<None Update="data.json">', '  <Generator>G</Generator>', '</None>')));
            expect(set(project(group('<None Include="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>')), undefined))
                .toBe(project(group('<None Include="data.json" />')));
        });

        it('leaves a conditioned value where it is', () => {
            const before = project(group('<None Update="data.json">', '  <CopyToOutputDirectory Condition="false">Always</CopyToOutputDirectory>', '</None>'));
            expect(set(before, undefined)).toBe(before);
        });

        it('keeps CRLF line ends', () => {
            const before = crlf(project(group('<None Include="a.txt" />', '<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>')));
            expect(set(before, undefined)).toBe(crlf(project(group('<None Include="a.txt" />'))));
        });
    });
});

describe('changeItemType: Visual Studio\'s Build Action change', () => {
    const change = (text: string, from: string, to: string, alreadyInTarget = false, file = at('Old.cs')) =>
        changeItemType(text, dir, file, { from, to, alreadyInTarget });

    it('a globbed file gets a Remove of its type and an Include of the new one', () => {
        expect(change(project(group('<PackageReference Include="Serilog" />')), 'Compile', 'None')).toBe(project(group(
            '<PackageReference Include="Serilog" />', '<Compile Remove="Old.cs" />', '<None Include="Old.cs" />',
        )));
    });

    it('and back again: both go, the project file is as before', () => {
        const before = project(group('<PackageReference Include="Serilog" />'));
        const moved = change(before, 'Compile', 'None');
        // MSBuild lists the file as None only now, and Compile has a Remove of it
        expect(change(moved, 'None', 'Compile')).toBe(before);
    });

    it('back and forth with metadata on the way restores the original text', () => {
        const before = project(group('<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>'));
        const toContent = changeItemType(before, dir, data, { from: 'None', to: 'Content' });
        expect(toContent).toBe(project(group(
            '<None Remove="data.json" />',
            '<Content Include="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</Content>',
        )));
        expect(changeItemType(toContent, dir, data, { from: 'Content', to: 'None' })).toBe(before);
    });

    it('a file the project file lists by itself gets an item of the new type in place of its own, metadata and Link kept', () => {
        const linked = path.resolve(dir, '..', 'Shared', 'Link.cs');
        const before = project(group('<Compile Include="..\\Shared\\Link.cs" Link="Common\\Link.cs">', '  <Generator>G</Generator>', '</Compile>'));
        expect(change(before, 'Compile', 'None', false, linked)).toBe(project(group(
            '<None Include="..\\Shared\\Link.cs" Link="Common\\Link.cs">', '  <Generator>G</Generator>', '</None>',
        )));
    });

    it('the new item takes the place of the file\'s own Include (as Visual Studio renames the element), its Updates go', () => {
        const before = project(group(
            '<None Include="a.txt" />',
            '<Compile Include="Old.cs" Generator="G" />',
            '<None Include="b.txt" />',
            '<Compile Update="Old.cs">', '  <CustomToolNamespace>Ns</CustomToolNamespace>', '</Compile>',
        ));
        expect(change(before, 'Compile', 'None')).toBe(project(group(
            '<None Include="a.txt" />',
            '<None Include="Old.cs" Generator="G">', '  <CustomToolNamespace>Ns</CustomToolNamespace>', '</None>',
            '<None Include="b.txt" />',
        )));
    });

    it('keeps the path of the own Include as written', () => {
        expect(change(project(group('<Compile Include="Sub/Old.cs" />')), 'Compile', 'None', false, at('Sub', 'Old.cs')))
            .toBe(project(group('<None Include="Sub/Old.cs" />')));
    });

    it('an Update-only file carries its metadata (the last value wins, attribute or child as written)', () => {
        const before = project(group(
            '<Compile Update="Old.cs" Generator="First" />',
            '<Compile Update="Old.cs">', '  <Generator>Second</Generator>', '  <CustomToolNamespace>Ns</CustomToolNamespace>', '</Compile>',
        ));
        expect(change(before, 'Compile', 'EmbeddedResource')).toBe(project(group(
            '<Compile Remove="Old.cs" />',
            '<EmbeddedResource Include="Old.cs">', '  <Generator>Second</Generator>', '  <CustomToolNamespace>Ns</CustomToolNamespace>', '</EmbeddedResource>',
        )));
    });

    it('a target type with a Remove of the file: the Remove goes and the glob brings the file back', () => {
        const before = project(group('<None Remove="Old.cs" />', '<Compile Include="Old.cs" />'));
        expect(change(before, 'Compile', 'None')).toBe(project(''));
    });

    it('a target type that has the file already (another glob): no Include, an Update for the metadata', () => {
        expect(change(project(group('<Compile Remove="x.cs" />')), 'Compile', 'None', true))
            .toBe(project(group('<Compile Remove="x.cs" />', '<Compile Remove="Old.cs" />')));
        const before = project(group('<Compile Update="Old.cs" Generator="G" />'));
        expect(change(before, 'Compile', 'None', true)).toBe(project(group('<Compile Remove="Old.cs" />', '<None Update="Old.cs" Generator="G" />')));
    });

    it('the same type changes nothing', () => {
        const before = project(group('<Compile Update="Old.cs" Generator="G" />'));
        expect(change(before, 'Compile', 'Compile')).toBe(before);
    });

    it('leaves conditioned items of the file alone (a conditioned Remove of the new type stays)', () => {
        const before = project(group('<None Remove="Old.cs" Condition="false" />', '<Compile Update="Old.cs" Condition="true" Generator="G" />'));
        const after = change(before, 'Compile', 'None');
        expect(after).toContain('<None Remove="Old.cs" Condition="false" />');
        expect(after).toContain('<Compile Update="Old.cs" Condition="true" Generator="G" />');
        expect(after).toContain('<None Include="Old.cs" />');
    });

    it('keeps CRLF line ends', () => {
        const before = crlf(project(group('<Compile Include="Old.cs" />')));
        expect(change(before, 'Compile', 'None')).toBe(crlf(project(group('<None Include="Old.cs" />'))));
    });
});
