import * as path from 'path';
import { ConversionFile, analyzeConversion, planConversion, previewText } from '../../../../services/nuget/convertToCentral';

const root = path.join(path.sep, 'repo');
const proj = (name: string) => path.join(root, 'src', name, `${name}.csproj`);
const project = (name: string, content: string): ConversionFile => ({ path: proj(name), content, kind: 'project' });
const sdk = (items: string, extra = '') => `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>

  <ItemGroup>
${items}
  </ItemGroup>
${extra}
</Project>
`;
const convert = (files: ConversionFile[], strategy: 'highest' | 'override' = 'highest', existingProps: string[] = []) => {
    const analysis = analyzeConversion({ solutionDir: root, files, existingProps });
    expect(analysis.refusal).toBeUndefined();
    return planConversion(analysis, strategy);
};
const edited = (plan: ReturnType<typeof convert>, file: string) => plan.edits.find(edit => edit.path === file)?.content;

describe('convert to Central Package Management: same versions', () => {
    const app = sdk(`    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
    <PackageReference Include="Serilog" Version="3.1.1" PrivateAssets="all" />`);
    const lib = sdk(`    <PackageReference Include="newtonsoft.json" Version="13.0.3">
      <IncludeAssets>compile</IncludeAssets>
    </PackageReference>
    <!-- <PackageReference Include="Polly" Version="8.0.0" /> -->`);

    it('writes Directory.Packages.props next to the solution with one PackageVersion per package', () => {
        const plan = convert([project('App', app), project('Lib', lib)]);
        expect(plan.propsPath).toBe(path.join(root, 'Directory.Packages.props'));
        expect(plan.propsContent).toBe(`<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="Newtonsoft.Json" Version="13.0.3" />
    <PackageVersion Include="Serilog" Version="3.1.1" />
  </ItemGroup>
</Project>
`);
    });

    it('removes Version and keeps the other attributes, metadata, comments and formatting', () => {
        const plan = convert([project('App', app), project('Lib', lib)]);
        expect(edited(plan, proj('App'))).toBe(sdk(`    <PackageReference Include="Newtonsoft.Json" />
    <PackageReference Include="Serilog" PrivateAssets="all" />`));
        expect(edited(plan, proj('Lib'))).toBe(sdk(`    <PackageReference Include="newtonsoft.json">
      <IncludeAssets>compile</IncludeAssets>
    </PackageReference>
    <!-- <PackageReference Include="Polly" Version="8.0.0" /> -->`));
        expect(plan.raised).toEqual([]);
        expect(plan.overrides).toEqual([]);
    });

    it('a > inside a quoted attribute (a Condition) does not end the tag: Version is removed or becomes VersionOverride (review: NU1008)', () => {
        const ref = (id: string, version: string) => `    <PackageReference Include="${id}" Condition="'$(LangVersion)' > '10'" Version="${version}" />`;
        const plan = convert([project('App', sdk(ref('X', '1.2.3'))), project('Lib', sdk(ref('X', '1.2.3')))]);
        expect(edited(plan, proj('App'))).toBe(sdk(`    <PackageReference Include="X" Condition="'$(LangVersion)' > '10'" />`));

        const overrides = convert([project('App', sdk(ref('X', '1.0.0'))), project('Lib', sdk(ref('X', '2.0.0'))), project('Web', sdk(ref('X', '2.0.0')))], 'override');
        expect(edited(overrides, proj('App'))).toBe(sdk(`    <PackageReference Include="X" Condition="'$(LangVersion)' > '10'" VersionOverride="1.0.0" />`));
    });

    it('removes a Version child element; a reference left without children closes itself', () => {
        const plan = convert([project('App', sdk(`    <PackageReference Include="Serilog">
      <Version>3.1.1</Version>
    </PackageReference>
    <PackageReference Include="Polly">
      <Version>8.0.0</Version>
      <PrivateAssets>all</PrivateAssets>
    </PackageReference>`))]);
        expect(edited(plan, proj('App'))).toBe(sdk(`    <PackageReference Include="Serilog" />
    <PackageReference Include="Polly">
      <PrivateAssets>all</PrivateAssets>
    </PackageReference>`));
        expect(plan.packageVersions).toEqual([{ id: 'Polly', version: '8.0.0' }, { id: 'Serilog', version: '3.1.1' }]);
    });

    it('keeps CRLF line endings and the indentation of the project files', () => {
        const crlf = '<Project Sdk="Microsoft.NET.Sdk">\r\n\t<ItemGroup>\r\n\t\t<PackageReference Include="Serilog" Version="3.1.1" />\r\n\t</ItemGroup>\r\n</Project>\r\n';
        const plan = convert([project('App', crlf)]);
        expect(edited(plan, proj('App'))).toBe('<Project Sdk="Microsoft.NET.Sdk">\r\n\t<ItemGroup>\r\n\t\t<PackageReference Include="Serilog" />\r\n\t</ItemGroup>\r\n</Project>\r\n');
        expect(plan.propsContent).toBe('<Project>\r\n\t<PropertyGroup>\r\n\t\t<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\r\n\t</PropertyGroup>\r\n'
            + '\t<ItemGroup>\r\n\t\t<PackageVersion Include="Serilog" Version="3.1.1" />\r\n\t</ItemGroup>\r\n</Project>\r\n');
    });

    it('keeps a version written as a property: the PackageVersion uses the same property', () => {
        const plan = convert([project('App', sdk('    <PackageReference Include="Serilog" Version="$(SerilogVersion)" />'))]);
        expect(plan.packageVersions).toEqual([{ id: 'Serilog', version: '$(SerilogVersion)' }]);
    });

    it('escapes ids and versions it writes', () => {
        const plan = convert([project('App', sdk('    <PackageReference Include="A&amp;B" Version="1.0.0" />'))]);
        expect(plan.propsContent).toContain('<PackageVersion Include="A&amp;B" Version="1.0.0" />');
    });
});

describe('convert to Central Package Management: different versions', () => {
    const files = () => [
        project('A', sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.0" />')),
        project('B', sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />')),
        project('C', sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.0" />')),
    ];

    it('reports the packages whose versions differ', () => {
        const analysis = analyzeConversion({ solutionDir: root, files: files(), existingProps: [] });
        expect(analysis.conflicts).toEqual([{ id: 'Microsoft.NET.Test.Sdk', versions: ['17.14.0', '17.14.1'] }]);
    });

    it('highest: one central version, the highest; the projects with a lower one are raised', () => {
        const plan = convert(files(), 'highest');
        expect(plan.packageVersions).toEqual([{ id: 'Microsoft.NET.Test.Sdk', version: '17.14.1' }]);
        for (const name of ['A', 'B', 'C']) {
            expect(edited(plan, proj(name))).toBe(sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" />'));
        }
        expect(plan.raised).toEqual([
            { file: proj('A'), id: 'Microsoft.NET.Test.Sdk', from: '17.14.0', to: '17.14.1' },
            { file: proj('C'), id: 'Microsoft.NET.Test.Sdk', from: '17.14.0', to: '17.14.1' },
        ]);
    });

    it('override: the version most projects use is central, the others keep theirs as VersionOverride', () => {
        const plan = convert(files(), 'override');
        expect(plan.packageVersions).toEqual([{ id: 'Microsoft.NET.Test.Sdk', version: '17.14.0' }]);
        expect(edited(plan, proj('A'))).toBe(sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" />'));
        expect(edited(plan, proj('B'))).toBe(sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" VersionOverride="17.14.1" />'));
        expect(plan.overrides).toEqual([{ file: proj('B'), id: 'Microsoft.NET.Test.Sdk', version: '17.14.1' }]);
        expect(plan.raised).toEqual([]);
    });

    it('override: a tie goes to the highest version; a Version child element becomes VersionOverride', () => {
        const plan = convert([
            project('A', sdk('    <PackageReference Include="Serilog">\n      <Version>3.0.0</Version>\n    </PackageReference>')),
            project('B', sdk('    <PackageReference Include="Serilog" Version="3.1.1" />')),
        ], 'override');
        expect(plan.packageVersions).toEqual([{ id: 'Serilog', version: '3.1.1' }]);
        expect(edited(plan, proj('A'))).toBe(sdk('    <PackageReference Include="Serilog">\n      <VersionOverride>3.0.0</VersionOverride>\n    </PackageReference>'));
    });

    it('versions that cannot be compared (a property, a range) are kept as VersionOverride also with highest', () => {
        const plan = convert([
            project('A', sdk('    <PackageReference Include="Serilog" Version="$(SerilogVersion)" />')),
            project('B', sdk('    <PackageReference Include="Serilog" Version="3.1.1" />')),
            project('C', sdk('    <PackageReference Include="Serilog" Version="3.1.1" />')),
        ], 'highest');
        expect(plan.packageVersions).toEqual([{ id: 'Serilog', version: '3.1.1' }]);
        expect(edited(plan, proj('A'))).toBe(sdk('    <PackageReference Include="Serilog" VersionOverride="$(SerilogVersion)" />'));
        expect(plan.raised).toEqual([]);
    });
});

describe('convert to Central Package Management: conditions', () => {
    const multi = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFrameworks>net8.0;net10.0</TargetFrameworks>
  </PropertyGroup>
  <ItemGroup Condition="'$(TargetFramework)' == 'net8.0'">
    <PackageReference Include="Microsoft.Extensions.Logging" Version="8.0.0" />
  </ItemGroup>
  <ItemGroup Condition="'$(TargetFramework)' == 'net10.0'">
    <PackageReference Include="Microsoft.Extensions.Logging" Version="10.0.0" />
  </ItemGroup>
  <ItemGroup>
    <PackageReference Include="Polly" Version="8.0.0" Condition="'$(Configuration)' == 'Debug'" />
  </ItemGroup>
</Project>
`;

    it('per-framework versions stay as they are: the highest is central, the other a VersionOverride (also with highest)', () => {
        const plan = convert([project('Multi', multi)], 'highest');
        expect(plan.packageVersions).toEqual([{ id: 'Microsoft.Extensions.Logging', version: '10.0.0' }, { id: 'Polly', version: '8.0.0' }]);
        expect(edited(plan, proj('Multi'))).toBe(multi
            .replace('Include="Microsoft.Extensions.Logging" Version="8.0.0"', 'Include="Microsoft.Extensions.Logging" VersionOverride="8.0.0"')
            .replace('Include="Microsoft.Extensions.Logging" Version="10.0.0"', 'Include="Microsoft.Extensions.Logging"')
            .replace('Include="Polly" Version="8.0.0"', 'Include="Polly"'));
        expect(plan.overrides).toEqual([{ file: proj('Multi'), id: 'Microsoft.Extensions.Logging', version: '8.0.0' }]);
        expect(plan.raised).toEqual([]);
    });

    it('a conditional reference is not a conflict to ask about; an unconditional one elsewhere sets the central version', () => {
        const files = [project('Multi', multi), project('Plain', sdk('    <PackageReference Include="Microsoft.Extensions.Logging" Version="8.0.0" />'))];
        const analysis = analyzeConversion({ solutionDir: root, files, existingProps: [] });
        expect(analysis.conflicts).toEqual([]);
        const plan = planConversion(analysis, 'highest');
        expect(plan.packageVersions[0]).toEqual({ id: 'Microsoft.Extensions.Logging', version: '8.0.0' });
        expect(edited(plan, proj('Multi'))).toContain('<PackageReference Include="Microsoft.Extensions.Logging" VersionOverride="10.0.0" />');
    });

    it('references in a Choose count as conditional', () => {
        const choose = sdk('    <PackageReference Include="Serilog" Version="3.1.1" />', `  <Choose>
    <When Condition="'$(TargetFramework)' == 'net8.0'">
      <ItemGroup>
        <PackageReference Include="Serilog" Version="3.0.0" />
      </ItemGroup>
    </When>
  </Choose>
`);
        const plan = convert([project('App', choose)], 'highest');
        expect(edited(plan, proj('App'))).toContain('<PackageReference Include="Serilog" VersionOverride="3.0.0" />');
    });
});

describe('convert to Central Package Management: what it refuses', () => {
    it('a Directory.Packages.props that projects already see', () => {
        const analysis = analyzeConversion({ solutionDir: root, files: [project('App', sdk('    <PackageReference Include="Serilog" Version="3.1.1" />'))], existingProps: [path.join(root, 'Directory.Packages.props')] });
        expect(analysis.refusal).toMatch(/already.*Directory\.Packages\.props/);
    });

    it('a project already on Central Package Management (the property, a VersionOverride)', () => {
        const onCpm = sdk('    <PackageReference Include="Serilog" />', '  <PropertyGroup>\n    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n');
        expect(analyzeConversion({ solutionDir: root, files: [project('App', onCpm)], existingProps: [] }).refusal).toMatch(/App\.csproj.*Central Package Management/);
        const override = sdk('    <PackageReference Include="Serilog" VersionOverride="3.1.1" />');
        expect(analyzeConversion({ solutionDir: root, files: [project('App', override)], existingProps: [] }).refusal).toMatch(/App\.csproj/);
    });

    it('nothing to convert: no reference with a version', () => {
        expect(analyzeConversion({ solutionDir: root, files: [project('App', sdk(''))], existingProps: [] }).refusal).toMatch(/no package/i);
    });

    it('a Directory.Build.props above the solution folder with versioned references', () => {
        const above: ConversionFile = { path: path.join(path.sep, 'Directory.Build.props'), content: sdk('    <PackageReference Include="StyleCop.Analyzers" Version="1.1.118" />'), kind: 'build', reaches: [proj('App')] };
        expect(analyzeConversion({ solutionDir: root, files: [project('App', sdk('    <PackageReference Include="Serilog" Version="3.1.1" />')), above], existingProps: [] }).refusal)
            .toMatch(/Directory\.Build\.props/);
    });
});

describe('convert to Central Package Management: projects that keep their own versions', () => {
    const floating = sdk('    <PackageReference Include="Serilog" Version="3.*" />\n    <PackageReference Include="Polly" Version="8.0.0" />');

    it('a floating version: the project opts out (ManagePackageVersionsCentrally false) and keeps its versions', () => {
        const plan = convert([project('Float', floating), project('App', sdk('    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />'))]);
        expect(plan.optOuts).toEqual([{ file: proj('Float'), reason: expect.stringMatching(/Serilog 3\.\*/) }]);
        expect(edited(plan, proj('Float'))).toBe(floating.replace('<TargetFramework>net8.0</TargetFramework>',
            '<TargetFramework>net8.0</TargetFramework>\n    <ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>'));
        expect(plan.packageVersions).toEqual([{ id: 'Newtonsoft.Json', version: '13.0.3' }]);
    });

    it('a reference without a version and a PackageReference Update with one', () => {
        const noVersion = convert([project('A', sdk('    <PackageReference Include="Serilog" />\n    <PackageReference Include="Polly" Version="8.0.0" />')),
            project('B', sdk('    <PackageReference Update="Serilog" Version="3.1.1" />\n    <PackageReference Include="Polly" Version="8.0.0" />')),
            project('C', sdk('    <PackageReference Include="Polly" Version="8.0.0" />'))]);
        expect(noVersion.optOuts.map(optOut => optOut.file)).toEqual([proj('A'), proj('B')]);
    });

    it('a project outside the solution folder does not see the new file: left unchanged', () => {
        const outside: ConversionFile = { path: path.join(path.sep, 'elsewhere', 'X', 'X.csproj'), content: sdk('    <PackageReference Include="Serilog" Version="3.1.1" />'), kind: 'project' };
        const plan = convert([outside, project('App', sdk('    <PackageReference Include="Polly" Version="8.0.0" />'))]);
        expect(plan.unchanged).toEqual([{ file: outside.path, reason: expect.any(String) }]);
        expect(plan.edits.map(edit => edit.path)).toEqual([proj('App')]);
        expect(plan.packageVersions).toEqual([{ id: 'Polly', version: '8.0.0' }]);
    });

    it('a Directory.Build.props in the solution folder is converted like a project', () => {
        const build: ConversionFile = { path: path.join(root, 'Directory.Build.props'), content: '<Project>\n  <ItemGroup>\n    <PackageReference Include="StyleCop.Analyzers" Version="1.1.118" PrivateAssets="all" />\n  </ItemGroup>\n</Project>\n', kind: 'build', reaches: [proj('App')] };
        const plan = convert([project('App', sdk('    <PackageReference Include="Polly" Version="8.0.0" />')), build]);
        expect(edited(plan, build.path)).toBe('<Project>\n  <ItemGroup>\n    <PackageReference Include="StyleCop.Analyzers" PrivateAssets="all" />\n  </ItemGroup>\n</Project>\n');
        expect(plan.packageVersions.map(entry => entry.id)).toEqual(['Polly', 'StyleCop.Analyzers']);
    });

    it('refuses when a project that must keep its versions gets references from a converted Directory.Build.props', () => {
        const build: ConversionFile = { path: path.join(root, 'Directory.Build.props'), content: '<Project>\n  <ItemGroup>\n    <PackageReference Include="StyleCop.Analyzers" Version="1.1.118" />\n  </ItemGroup>\n</Project>\n', kind: 'build', reaches: [proj('Float')] };
        expect(analyzeConversion({ solutionDir: root, files: [project('Float', floating), build], existingProps: [] }).refusal).toMatch(/Float\.csproj/);
    });

    // Issue #36: the project stayed unchanged without an error, the preview said it keeps its versions, and the new
    // Directory.Packages.props switched CPM on for it (NU1008 on restore)
    const app = project('App', sdk('    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />'));
    it('refuses, naming the project, when ManagePackageVersionsCentrally false cannot be written: an existing one under a condition', () => {
        const conditioned = sdk('    <PackageReference Include="Serilog" Version="3.*" />',
            '  <PropertyGroup>\n    <ManagePackageVersionsCentrally Condition="\'$(CI)\'==\'true\'">false</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n');
        const analysis = analyzeConversion({ solutionDir: root, files: [project('Float', conditioned), app], existingProps: [] });
        expect(analysis.refusal).toMatch(/Float\.csproj/);
        expect(analysis.refusal).toMatch(/ManagePackageVersionsCentrally/);
    });

    it('refuses when ManagePackageVersionsCentrally false cannot be written: an existing one on several lines', () => {
        const multiLine = sdk('    <PackageReference Include="Serilog" Version="3.*" />',
            '  <PropertyGroup>\n    <ManagePackageVersionsCentrally>\n      false\n    </ManagePackageVersionsCentrally>\n  </PropertyGroup>\n');
        expect(analyzeConversion({ solutionDir: root, files: [project('Float', multiLine), app], existingProps: [] }).refusal).toMatch(/Float\.csproj/);
    });

    it('refuses when ManagePackageVersionsCentrally false cannot be written: a malformed project file (a PropertyGroup not closed)', () => {
        const malformed = sdk('    <PackageReference Include="Serilog" Version="3.*" />', '  <PropertyGroup>\n    <Nullable>enable</Nullable>\n');
        expect(analyzeConversion({ solutionDir: root, files: [project('Float', malformed), app], existingProps: [] }).refusal).toMatch(/Float\.csproj/);
    });
});

describe('convert to Central Package Management: the preview', () => {
    it('names the new file, the packages, the project files and the version changes', () => {
        const plan = convert([
            project('A', sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.0" />')),
            project('B', sdk('    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />\n    <PackageReference Include="Serilog" Version="3.*" />')),
        ]);
        const { message, detail } = previewText(plan, root);
        expect(message).toMatch(/Central Package Management/);
        expect(detail).toContain('Directory.Packages.props');
        expect(detail).toContain('Microsoft.NET.Test.Sdk 17.14.0');
        expect(detail).toContain('A.csproj');
        expect(detail).toMatch(/ManagePackageVersionsCentrally false[\s\S]*B\.csproj: floating version Serilog 3\.\*/);
        expect(detail).toContain('with 1 package version:');
    });
});
