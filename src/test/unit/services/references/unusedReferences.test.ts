import * as path from 'path';
import { declaredReferences, removeReferencesEdit, unusedReferenceRows, UnusedReferencesResult } from '../../../../services/references/unusedReferences';

const dir = path.resolve('/src/App');
const lib = path.resolve('/src/Lib/Lib.csproj');
const used = path.resolve('/src/Used/Used.csproj');

const PROJECT = `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>

  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
    <!-- dates in words -->
    <PackageReference Include="Humanizer.Core" Version="2.14.1" />
    <PackageReference Include="StyleCop.Analyzers" Version="1.1.118">
      <PrivateAssets>all</PrivateAssets>
    </PackageReference>
  </ItemGroup>

  <ItemGroup>
    <ProjectReference Include="..\\Lib\\Lib.csproj" />
    <ProjectReference Include="..\\Used\\Used.csproj" />
  </ItemGroup>

</Project>
`;

const result = (references: UnusedReferencesResult['references']): UnusedReferencesResult => ({ references, compileErrors: 0, frameworks: 1, analysedFrameworks: 1 });

const verdicts = result([
    { kind: 'package', name: 'Newtonsoft.Json', used: true },
    { kind: 'package', name: 'Humanizer.Core', used: false },
    { kind: 'package', name: 'StyleCop.Analyzers', used: false, keepReason: 'analyzers' },
    { kind: 'project', name: 'Lib', path: lib, used: false },
    { kind: 'project', name: 'Used', path: used, used: true },
]);

describe('Remove Unused References: the rows', () => {
    it('lists the unused references of the project file: Remove, or Keep with the reason when the build may need them', () => {
        const rows = unusedReferenceRows(verdicts, PROJECT, dir);

        expect(rows.map(row => [row.name, row.kind, row.action])).toEqual([
            ['Humanizer.Core', 'package', 'remove'],
            ['StyleCop.Analyzers', 'package', 'keep'],
            ['Lib', 'project', 'remove'],
        ]);
        expect(rows[1].reason).toMatch(/analyzers/);
        expect(rows[0].reason).toBeUndefined();
    });

    it('leaves out what the project file does not name (Directory.Build.props, the SDK) and what is marked TreatAsUsed', () => {
        const project = PROJECT
            .replace('<PackageReference Include="Humanizer.Core" Version="2.14.1" />', '<PackageReference Include="Humanizer.Core" Version="2.14.1" TreatAsUsed="true" />');
        const rows = unusedReferenceRows(result([
            ...verdicts.references,
            { kind: 'package', name: 'FromDirectoryBuildProps', used: false },
        ]), project, dir);

        expect(rows.map(row => row.name)).toEqual(['StyleCop.Analyzers', 'Lib']);
    });

    it('keeps project references for the build order, analyzer projects and the resources of an Aspire AppHost', () => {
        const buildOrder = PROJECT.replace('<ProjectReference Include="..\\Lib\\Lib.csproj" />', '<ProjectReference Include="..\\Lib\\Lib.csproj" ReferenceOutputAssembly="false" />');
        expect(unusedReferenceRows(verdicts, buildOrder, dir).find(row => row.name === 'Lib')).toMatchObject({ action: 'keep', reason: expect.stringMatching(/ReferenceOutputAssembly/) });

        const generator = PROJECT.replace('<ProjectReference Include="..\\Lib\\Lib.csproj" />',
            '<ProjectReference Include="..\\Lib\\Lib.csproj">\n      <OutputItemType>Analyzer</OutputItemType>\n    </ProjectReference>');
        expect(unusedReferenceRows(verdicts, generator, dir).find(row => row.name === 'Lib')).toMatchObject({ action: 'keep', reason: expect.stringMatching(/Analyzer/) });

        const appHost = PROJECT.replace('<Project Sdk="Microsoft.NET.Sdk">', '<Project Sdk="Microsoft.NET.Sdk">\n  <Sdk Name="Aspire.AppHost.Sdk" Version="9.5.0" />');
        expect(unusedReferenceRows(verdicts, appHost, dir).find(row => row.name === 'Lib')).toMatchObject({ action: 'keep', reason: expect.stringMatching(/Aspire/) });
    });

    it('reads metadata from attributes and child elements', () => {
        const declared = declaredReferences(PROJECT, dir);

        expect(declared.find(item => item.include === 'StyleCop.Analyzers')?.metadata).toMatchObject({ privateassets: 'all', version: '1.1.118' });
        expect(declared.filter(item => item.kind === 'project').map(item => item.include)).toEqual([lib, used]);
    });
});

describe('Remove Unused References: the project file edit', () => {
    it('removes the chosen package and project references and keeps the rest of the file as it was', () => {
        const edit = removeReferencesEdit(PROJECT, dir, ['package:Humanizer.Core', `project:${lib}`]);

        expect(edit.removed).toBe(2);
        expect(edit.content).toBe(PROJECT
            .replace('    <PackageReference Include="Humanizer.Core" Version="2.14.1" />\n', '')
            .replace('    <ProjectReference Include="..\\Lib\\Lib.csproj" />\n', ''));
    });

    it('removes a reference with metadata children, and an item group it leaves empty', () => {
        const edit = removeReferencesEdit(PROJECT, dir, ['package:StyleCop.Analyzers', `project:${lib}`, `project:${used}`]);

        expect(edit.content).not.toMatch(/StyleCop|PrivateAssets|ProjectReference/);
        expect(edit.content).toContain('<!-- dates in words -->');
        expect(edit.content).toContain('<PackageReference Include="Humanizer.Core" Version="2.14.1" />');
        expect(edit.content.match(/<ItemGroup>/g)).toHaveLength(1);
        expect(edit.content).not.toMatch(/\n\n\n/);
    });

    it('keeps CRLF line endings', () => {
        const crlf = PROJECT.replace(/\n/g, '\r\n');

        const edit = removeReferencesEdit(crlf, dir, ['package:Humanizer.Core']);

        expect(edit.content).toBe(crlf.replace('    <PackageReference Include="Humanizer.Core" Version="2.14.1" />\r\n', ''));
    });

    it('matches package ids without case and removes nothing for an id the file does not have', () => {
        expect(removeReferencesEdit(PROJECT, dir, ['package:humanizer.core']).removed).toBe(1);
        expect(removeReferencesEdit(PROJECT, dir, ['package:Missing', 'bogus']).content).toBe(PROJECT);
    });
});
