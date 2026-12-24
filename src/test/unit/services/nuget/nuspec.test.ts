import { normalizeVersion, parseNuspec } from '../../../../services/nuget/nuspec';

describe('parseNuspec', () => {
    it('reads the metadata a package shows', () => {
        const spec = parseNuspec(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
  <metadata minClientVersion="2.12">
    <id>Contoso.Utility</id>
    <version>1.2.0-beta.1</version>
    <title>Contoso Utility</title>
    <authors>Ann, Bob</authors>
    <description>Helpers &amp; tools &lt;3</description>
    <tags>helpers  tools</tags>
    <projectUrl>https://contoso.example/utility</projectUrl>
    <license type="expression">MIT</license>
    <icon>images\\icon.png</icon>
    <readme>docs/README.md</readme>
    <packageTypes><packageType name="DotnetTool" /></packageTypes>
    <dependencies>
      <group targetFramework="net8.0">
        <dependency id="Newtonsoft.Json" version="13.0.1" exclude="Build" />
      </group>
      <group targetFramework=".NETStandard2.0">
        <dependency id="System.Memory" version="[4.5.5, )" />
      </group>
    </dependencies>
  </metadata>
</package>`);
        expect(spec).toEqual({
            id: 'Contoso.Utility',
            version: '1.2.0-beta.1',
            title: 'Contoso Utility',
            authors: ['Ann', 'Bob'],
            description: 'Helpers & tools <3',
            tags: ['helpers', 'tools'],
            projectUrl: 'https://contoso.example/utility',
            licenseUrl: 'https://licenses.nuget.org/MIT',
            icon: 'images/icon.png',
            readme: 'docs/README.md',
            packageTypes: ['DotnetTool'],
            dependencies: [{ id: 'Newtonsoft.Json', range: '13.0.1' }, { id: 'System.Memory', range: '[4.5.5, )' }],
        });
    });

    it('reads dependencies without groups, the old iconUrl and licenseUrl, and leaves out what is missing', () => {
        const spec = parseNuspec(`<package><metadata><id>Old</id><version>1.0</version><authors>Me</authors><description>d</description>
            <iconUrl>https://example.org/icon.png</iconUrl><licenseUrl>https://example.org/license</licenseUrl>
            <dependencies><dependency id="A" version="1.0" /><dependency id="B" /></dependencies></metadata></package>`);
        expect(spec).toEqual({
            id: 'Old', version: '1.0.0', authors: ['Me'], description: 'd', tags: [], packageTypes: [],
            iconUrl: 'https://example.org/icon.png', licenseUrl: 'https://example.org/license',
            dependencies: [{ id: 'A', range: '1.0' }, { id: 'B', range: '' }],
        });
    });

    it('is undefined without an id or a version', () => {
        expect(parseNuspec('<package><metadata><id>X</id></metadata></package>')).toBeUndefined();
        expect(parseNuspec('not xml')).toBeUndefined();
    });
});

describe('normalizeVersion (as NuGet names the folders)', () => {
    it.each([
        ['1.0', '1.0.0'],
        ['1', '1.0.0'],
        ['1.2.3', '1.2.3'],
        ['1.2.3.0', '1.2.3'],
        ['1.2.3.4', '1.2.3.4'],
        ['01.002.3', '1.2.3'],
        ['1.0-beta', '1.0.0-beta'],
        ['2.0.0+build.7', '2.0.0'],
        ['2.0.0-rc.1+sha', '2.0.0-rc.1'],
    ])('%s is %s', (version, normalized) => {
        expect(normalizeVersion(version)).toBe(normalized);
    });
});
