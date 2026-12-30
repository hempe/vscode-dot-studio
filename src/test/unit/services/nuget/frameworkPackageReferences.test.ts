import * as fs from 'fs';
import * as path from 'path';
import {
    conditionFrameworks, frameworkIdentifier, frameworkRows, referencedIds, removeFrameworkPackageReferences, setFrameworkPackageReferences,
} from '../../../../services/nuget/frameworkPackageReferences';
import { applyEdit } from '../../../../services/nuget/centralPackageEdits';

const fixture = fs.readFileSync(path.join(__dirname, '../../../../__fixtures__/multi-target-packages/Lib/Lib.csproj'), 'utf8');
const both = ['net8.0', 'net10.0'];

describe('conditions on the target framework (#116)', () => {
    const three = ['net48', 'net8.0', 'net10.0'];

    it.each([
        [`'$(TargetFramework)' == 'net8.0'`, ['net8.0']],
        [`"$(TargetFramework)"=="NET8.0"`, ['net8.0']],
        [`'net10.0' == '$(TargetFramework)'`, ['net10.0']],
        [`'$(TargetFramework)' != 'net48'`, ['net8.0', 'net10.0']],
        [`'$(TargetFramework)' == 'net48' Or '$(TargetFramework)' == 'net10.0'`, ['net48', 'net10.0']],
        [`('$(TargetFramework)' == 'net48' or '$(TargetFramework)' == 'net8.0') and '$(TargetFramework)' != 'net48'`, ['net8.0']],
        [`$(TargetFramework.StartsWith('net4'))`, ['net48']],
        [`!$(TargetFramework.StartsWith('net4'))`, ['net8.0', 'net10.0']],
        [`'$(TargetFrameworkIdentifier)' == '.NETFramework'`, ['net48']],
        [`'$([MSBuild]::GetTargetFrameworkIdentifier('$(TargetFramework)'))' == '.NETCoreApp'`, ['net8.0', 'net10.0']],
        [`'$(TargetFramework)' == 'net6.0'`, []],
        ['', three],
    ])('%s', (condition, expected) => {
        expect(conditionFrameworks(condition, three)).toEqual(expected);
    });

    it.each([
        `'$(Configuration)' == 'Debug'`,
        `'$(TargetFramework)' == 'net8.0' and '$(Configuration)' == 'Debug'`,
        `$([MSBuild]::IsTargetFrameworkCompatible('$(TargetFramework)', 'net8.0'))`,
        `'$(TargetFramework)' == '$(Main)'`,
    ])('not understood: %s', condition => {
        expect(conditionFrameworks(condition, three)).toBeUndefined();
    });

    it('knows the framework families', () => {
        expect(['net48', 'net472', 'netstandard2.0', 'netcoreapp3.1', 'net8.0', 'net10.0-windows'].map(frameworkIdentifier))
            .toEqual(['.NETFramework', '.NETFramework', '.NETStandard', '.NETCoreApp', '.NETCoreApp', '.NETCoreApp']);
    });
});

describe('framework rows of a package (#116)', () => {
    it('splits a package with another version per framework', () => {
        expect(frameworkRows(fixture, 'Serilog', both)).toEqual([
            { frameworks: ['net8.0'], version: '3.1.1' },
            { frameworks: ['net10.0'], version: '4.0.0' },
        ]);
    });

    it('splits a package that only some frameworks reference (ids without case)', () => {
        expect(frameworkRows(fixture, 'polly', both)).toEqual([{ frameworks: ['net8.0'], version: '8.0.0' }, { frameworks: ['net10.0'] }]);
    });

    it('leaves a package that is the same for every framework', () => {
        expect(frameworkRows(fixture, 'Newtonsoft.Json', both)).toBeUndefined();
        const same = fixture.replace('Version="4.0.0"', 'Version="3.1.1"');
        expect(frameworkRows(same, 'Serilog', both)).toBeUndefined();
    });

    it('leaves a project with one framework, and a package it does not reference', () => {
        expect(frameworkRows(fixture, 'Serilog', ['net8.0'])).toBeUndefined();
        expect(frameworkRows(fixture, 'Humanizer.Core', both)).toBeUndefined();
    });

    it('a reference for several frameworks is one row; the frameworks in the project\'s order', () => {
        const project = `<Project>
  <ItemGroup Condition="'$(TargetFramework)' == 'net10.0'">
    <PackageReference Include="A" Version="2.0.0" />
  </ItemGroup>
  <ItemGroup Condition="'$(TargetFrameworkIdentifier)' == '.NETFramework'">
    <PackageReference Include="A" Version="1.0.0" />
  </ItemGroup>
</Project>`;
        expect(frameworkRows(project, 'A', ['net472', 'net48', 'net10.0'])).toEqual([
            { frameworks: ['net472', 'net48'], version: '1.0.0' },
            { frameworks: ['net10.0'], version: '2.0.0' },
        ]);
    });

    it('a condition on the reference itself counts, also with the group\'s', () => {
        const project = `<Project>
  <ItemGroup>
    <PackageReference Include="A" Version="1.0.0" Condition="'$(TargetFramework)' == 'net48'" />
    <PackageReference Include="A" Version="2.0.0" Condition="'$(TargetFramework)' != 'net48'">
      <PrivateAssets>all</PrivateAssets>
    </PackageReference>
  </ItemGroup>
</Project>`;
        expect(frameworkRows(project, 'A', ['net48', 'net8.0'])).toEqual([{ frameworks: ['net48'], version: '1.0.0' }, { frameworks: ['net8.0'], version: '2.0.0' }]);
    });

    it.each([
        ['a condition it does not follow', `<ItemGroup Condition="'$(Configuration)' == 'Debug'"><PackageReference Include="A" Version="1.0.0" /></ItemGroup>`],
        ['a version written as a property', `<ItemGroup Condition="'$(TargetFramework)' == 'net48'"><PackageReference Include="A" Version="$(AVersion)" /></ItemGroup>`],
        ['a Choose', `<Choose><When Condition="'$(TargetFramework)' == 'net48'"><ItemGroup><PackageReference Include="A" Version="1.0.0" /></ItemGroup></When></Choose>`],
        ['a PackageReference Update', `<ItemGroup Condition="'$(TargetFramework)' == 'net48'"><PackageReference Include="A" Version="1.0.0" /></ItemGroup><ItemGroup><PackageReference Update="A" Version="1.1.0" /></ItemGroup>`],
        ['two references for one framework', `<ItemGroup><PackageReference Include="A" Version="1.0.0" /></ItemGroup><ItemGroup Condition="'$(TargetFramework)' == 'net48'"><PackageReference Include="A" Version="2.0.0" /></ItemGroup>`],
    ])('not split: %s', (_name, items) => {
        expect(frameworkRows(`<Project>${items}</Project>`, 'A', ['net48', 'net8.0'])).toBeUndefined();
    });

    it('a reference in a comment or a target does not count', () => {
        const project = fixture.replace('<!-- net8.0 stays on Serilog 3 on purpose -->', '<!-- <PackageReference Include="Serilog" Version="1.0.0" /> -->')
            .replace('</Project>', '<Target Name="X"><ItemGroup><PackageReference Include="Serilog" Version="9.9.9" /></ItemGroup></Target>\n</Project>');
        expect(frameworkRows(project, 'Serilog', both)).toEqual([{ frameworks: ['net8.0'], version: '3.1.1' }, { frameworks: ['net10.0'], version: '4.0.0' }]);
    });

    it('lists the ids the file references', () => {
        expect(referencedIds(fixture)).toEqual(['Newtonsoft.Json', 'Serilog', 'Polly']);
    });
});

describe('edits per framework (#116)', () => {
    it('Update for one framework changes its reference only, and nothing else of the file', () => {
        expect(setFrameworkPackageReferences(fixture, 'Serilog', '4.0.0', ['net8.0'], both))
            .toBe(fixture.replace('<PackageReference Include="Serilog" Version="3.1.1" />', '<PackageReference Include="Serilog" Version="4.0.0" />'));
    });

    it('Update for every framework keeps each framework\'s reference (no unconditional one, none added)', () => {
        const edited = setFrameworkPackageReferences(fixture, 'Serilog', '4.1.0', both, both);
        expect(edited).toBe(fixture.replace('"Serilog" Version="3.1.1"', '"Serilog" Version="4.1.0"').replace('"Serilog" Version="4.0.0"', '"Serilog" Version="4.1.0"'));
    });

    it('Install for a framework without the package goes into that framework\'s ItemGroup', () => {
        expect(setFrameworkPackageReferences(fixture, 'Polly', '8.2.0', ['net10.0'], both)).toBe(fixture.replace(
            '    <PackageReference Include="Serilog" Version="4.0.0" />\n',
            '    <PackageReference Include="Serilog" Version="4.0.0" />\n    <PackageReference Include="Polly" Version="8.2.0" />\n'));
    });

    it('Install for a framework without an ItemGroup of its own adds one with the condition dotnet add package writes', () => {
        const project = fixture.replace(/\n {2}<ItemGroup Condition="'\$\(TargetFramework\)' == 'net10.0'">[\s\S]*?<\/ItemGroup>\n/, '');
        expect(setFrameworkPackageReferences(project, 'Polly', '8.2.0', ['net10.0'], both)).toBe(project.replace('</ItemGroup>\n\n</Project>',
            `</ItemGroup>\n\n  <ItemGroup Condition="'$(TargetFramework)' == 'net10.0'">\n    <PackageReference Include="Polly" Version="8.2.0" />\n  </ItemGroup>\n\n</Project>`));
    });

    it('keeps CRLF line ends and a version written as a child element', () => {
        const project = `<Project>\r\n  <ItemGroup Condition="'$(TargetFramework)' == 'net48'">\r\n    <PackageReference Include="A">\r\n      <Version>1.0.0</Version>\r\n    </PackageReference>\r\n  </ItemGroup>\r\n</Project>\r\n`;
        const edited = setFrameworkPackageReferences(project, 'A', '1.1.0', ['net48'], ['net48', 'net8.0']);
        expect(edited).toBe(project.replace('<Version>1.0.0</Version>', '<Version>1.1.0</Version>'));
        const added = setFrameworkPackageReferences(project, 'A', '2.0.0', ['net8.0'], ['net48', 'net8.0']);
        expect(added).toContain(`\r\n  <ItemGroup Condition="'$(TargetFramework)' == 'net8.0'">\r\n    <PackageReference Include="A" Version="2.0.0" />\r\n  </ItemGroup>\r\n</Project>`);
        expect(added.replace(/\r\n/g, '')).not.toContain('\n');
    });

    it('Uninstall for one framework takes its reference out; an ItemGroup left empty goes too', () => {
        expect(removeFrameworkPackageReferences(fixture, 'Serilog', ['net8.0'], both))
            .toBe(fixture.replace('    <PackageReference Include="Serilog" Version="3.1.1" />\n', ''));
        expect(removeFrameworkPackageReferences(fixture, 'Serilog', ['net10.0'], both))
            .toBe(fixture.replace(/ {2}<ItemGroup Condition="'\$\(TargetFramework\)' == 'net10.0'">\n.*\n {2}<\/ItemGroup>\n\n/, ''));
    });

    it('runs as a planned edit of the operations', () => {
        expect(applyEdit(fixture, { kind: 'setFrameworkPackageReferences', file: 'Lib.csproj', id: 'Serilog', version: '4.0.0', selected: ['net8.0'], frameworks: both }))
            .toBe(setFrameworkPackageReferences(fixture, 'Serilog', '4.0.0', ['net8.0'], both));
        expect(applyEdit(fixture, { kind: 'removeFrameworkPackageReferences', file: 'Lib.csproj', id: 'Polly', selected: ['net8.0'], frameworks: both }))
            .not.toContain('Polly');
    });
});
