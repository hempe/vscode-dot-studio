import {
    contextAt, findPackageEntries, isPackageFile, latestStable, outdatedEntries, packageCodeActions, versionCompletions, centralVersionOf, hoverMarkdown,
} from '../../../../services/nuget/projectFilePackages';

/** The offset of the `|` in the text, and the text without it */
function at(marked: string): { text: string; offset: number } {
    const offset = marked.indexOf('|');
    return { text: marked.slice(0, offset) + marked.slice(offset + 1), offset };
}

describe('isPackageFile', () => {
    it.each([
        ['/s/App/App.csproj', true], ['/s/App/App.vbproj', true], ['/s/App/App.fsproj', true],
        ['/s/Directory.Build.props', true], ['/s/Directory.Build.targets', true], ['/s/Directory.Packages.props', true],
        ['C:\\s\\directory.packages.props', true],
        ['/s/App/App.cs', false], ['/s/nuget.config', false], ['/s/Other.props', false], ['/s/App/App.csproj.user', false],
    ])('%s: %s', (file, expected) => {
        expect(isPackageFile(file)).toBe(expected);
    });
});

describe('findPackageEntries', () => {
    it('reads the id and the Version attribute with their offsets', () => {
        const text = '<ItemGroup>\n  <PackageReference Include="Serilog" Version="4.1.0" />\n</ItemGroup>';
        const [entry] = findPackageEntries(text);
        expect(entry.tag).toBe('PackageReference');
        expect(entry.id).toBe('Serilog');
        expect(text.slice(entry.idSpan.start, entry.idSpan.end)).toBe('Serilog');
        expect(entry.version?.text).toBe('4.1.0');
        expect(entry.version?.kind).toBe('Version');
        expect(text.slice(entry.version!.start, entry.version!.end)).toBe('4.1.0');
        expect(entry.conditional).toBe(false);
    });

    it('reads Update=, single quotes, PackageVersion and GlobalPackageReference', () => {
        const text = `<PackageReference Update='Serilog' Version='4.1.0'/>
<PackageVersion Include="Polly" Version="8.0.0" />
<GlobalPackageReference Include="Nerdbank.GitVersioning" Version="3.6.0" />`;
        expect(findPackageEntries(text).map(entry => [entry.tag, entry.id, entry.idAttribute, entry.version?.text])).toEqual([
            ['PackageReference', 'Serilog', 'Update', '4.1.0'],
            ['PackageVersion', 'Polly', 'Include', '8.0.0'],
            ['GlobalPackageReference', 'Nerdbank.GitVersioning', 'Include', '3.6.0'],
        ]);
    });

    it('reads <Version> and <VersionOverride> child elements; VersionOverride wins', () => {
        const text = `<PackageReference Include="Serilog">
  <Version>4.1.0</Version>
</PackageReference>
<PackageReference Include="Polly" Version="8.0.0" VersionOverride="7.2.4" />`;
        const [serilog, polly] = findPackageEntries(text);
        expect(serilog.version?.kind).toBe('VersionElement');
        expect(text.slice(serilog.version!.start, serilog.version!.end)).toBe('4.1.0');
        expect(polly.version?.kind).toBe('VersionOverride');
        expect(polly.version?.text).toBe('7.2.4');
        expect(polly.versionPlaces).toBe(2);
    });

    it('a PackageReference without a version (CPM) has none', () => {
        const [entry] = findPackageEntries('<PackageReference Include="Serilog" />');
        expect(entry.version).toBeUndefined();
    });

    it('marks a Condition on the element or its ItemGroup', () => {
        const text = `<ItemGroup Condition="'$(TargetFramework)' == 'net8.0'">
  <PackageReference Include="A" Version="1.0.0" />
</ItemGroup>
<ItemGroup>
  <PackageReference Include="B" Version="1.0.0" Condition="'$(X)' == 'y'" />
  <PackageReference Include="C" Version="1.0.0" />
</ItemGroup>`;
        expect(findPackageEntries(text).map(entry => [entry.id, entry.conditional])).toEqual([['A', true], ['B', true], ['C', false]]);
    });

    it('a > inside a quoted attribute does not end the tag (review)', () => {
        const text = `<ItemGroup Condition="'$(LangVersion)' > '10'">
  <PackageReference Include="X" Condition="'$(LangVersion)' > '10'" Version="1.2.3" />
  <PackageReference Include="Y" Condition="'$(A)' > '1'">
    <Version>2.0.0</Version>
  </PackageReference>
</ItemGroup>`;
        const entries = findPackageEntries(text);
        expect(entries.map(entry => [entry.id, entry.version?.text, entry.conditional])).toEqual([['X', '1.2.3', true], ['Y', '2.0.0', true]]);
        expect(text.slice(entries[0].span.start, entries[0].span.end)).toBe(`<PackageReference Include="X" Condition="'$(LangVersion)' > '10'" Version="1.2.3" />`);
        expect(text.slice(entries[1].span.end - 19, entries[1].span.end)).toBe('</PackageReference>');
    });

    it('marks a ItemGroup Condition with a > in it, also after a > in an attribute', () => {
        const text = `<ItemGroup Label="a > b" Condition="'$(X)' == 'y'">\n  <PackageReference Include="A" Version="1.0.0" />\n</ItemGroup>`;
        expect(findPackageEntries(text).map(entry => entry.conditional)).toEqual([true]);
    });

    it('skips commented-out references', () => {
        const text = '<!-- <PackageReference Include="Old" Version="1.0.0" /> -->\n<PackageReference Include="New" Version="2.0.0" />';
        expect(findPackageEntries(text).map(entry => entry.id)).toEqual(['New']);
    });
});

describe('contextAt', () => {
    it('inside Include="…" of a PackageReference: the id, with the typed text', () => {
        const { text, offset } = at('<PackageReference Include="Seri|log" Version="4.1.0" />');
        const context = contextAt(text, offset);
        expect(context).toEqual(expect.objectContaining({ kind: 'id', tag: 'PackageReference', typed: 'Seri' }));
        expect(text.slice(context!.span.start, context!.span.end)).toBe('Serilog');
    });

    it('while typing: no closing quote yet', () => {
        const { text, offset } = at('<ItemGroup>\n  <PackageVersion Include="Ser|\n</ItemGroup>');
        expect(contextAt(text, offset)).toEqual(expect.objectContaining({ kind: 'id', tag: 'PackageVersion', typed: 'Ser', span: { start: offset - 3, end: offset } }));
    });

    it('inside Version="…": the version of that id', () => {
        const { text, offset } = at('<PackageReference Include="Serilog" Version="4.|1.0" />');
        const context = contextAt(text, offset);
        expect(context).toEqual(expect.objectContaining({ kind: 'version', id: 'Serilog', typed: '4.' }));
        expect(text.slice(context!.span.start, context!.span.end)).toBe('4.1.0');
    });

    it('inside VersionOverride="" and with Update= and the id after the version', () => {
        expect(contextAt(...Object.values(at('<PackageReference Include="Polly" VersionOverride="|" />')) as [string, number]))
            .toEqual(expect.objectContaining({ kind: 'version', id: 'Polly', typed: '' }));
        expect(contextAt(...Object.values(at('<PackageReference Version="|" Update="Polly" />')) as [string, number]))
            .toEqual(expect.objectContaining({ kind: 'version', id: 'Polly' }));
    });

    it('inside a <Version> element of a PackageReference', () => {
        const { text, offset } = at('<PackageReference Include="Serilog">\n  <Version>4.|</Version>\n</PackageReference>');
        expect(contextAt(text, offset)).toEqual(expect.objectContaining({ kind: 'version', id: 'Serilog', typed: '4.' }));
    });

    it('nothing elsewhere: other attributes, other elements, text, a <Version> of the project', () => {
        for (const marked of [
            '<PackageReference Include="Serilog" PrivateAssets="a|ll" />',
            '<ProjectReference Include="..\\Lib\\Li|b.csproj" />',
            '<PackageReference Include="Serilog" /> |',
            '<PropertyGroup><Version>1.|0.0</Version></PropertyGroup>',
            '<PackageReference Include="Serilog" Version="4.1.0" /><!-- <PackageReference Include="X|" -->',
        ]) {
            const { text, offset } = at(marked);
            expect([marked, contextAt(text, offset)]).toEqual([marked, undefined]);
        }
    });
});

describe('versionCompletions', () => {
    const versions = ['4.3.0', '4.2.0', '4.1.0', '4.3.1-dev-02', '3.1.1', '4.10.0'];

    it('newest first, stable only by default', () => {
        expect(versionCompletions(versions, '', false).map(item => item.label)).toEqual(['4.10.0', '4.3.0', '4.2.0', '4.1.0', '3.1.1']);
    });

    it('sortText keeps that order', () => {
        const items = versionCompletions(versions, '', false);
        expect([...items].sort((a, b) => a.sortText.localeCompare(b.sortText)).map(item => item.label)).toEqual(items.map(item => item.label));
    });

    it('prereleases when the typed text has a - or the setting says so', () => {
        expect(versionCompletions(versions, '4.3.1-', false).map(item => item.label)).toContain('4.3.1-dev-02');
        expect(versionCompletions(versions, '', true).map(item => item.label)).toEqual(['4.10.0', '4.3.1-dev-02', '4.3.0', '4.2.0', '4.1.0', '3.1.1']);
    });

    it('the newest stable is marked as the latest', () => {
        expect(versionCompletions(versions, '', false)[0].latest).toBe(true);
        expect(versionCompletions(versions, '', false)[1].latest).toBe(false);
    });
});

describe('latestStable', () => {
    it('the highest version without a prerelease label', () => {
        expect(latestStable(['4.1.0', '4.10.0', '5.0.0-rc.1', '4.2.0'])).toBe('4.10.0');
        expect(latestStable(['1.0.0-beta'])).toBeUndefined();
        expect(latestStable(undefined)).toBeUndefined();
    });
});

describe('outdatedEntries', () => {
    const text = `<PackageReference Include="Serilog" Version="4.1.0" />
<PackageReference Include="Polly" Version="8.0.0" />
<PackageReference Include="Ranged" Version="[1.0.0, 2.0.0)" />
<PackageReference Include="Prop" Version="$(PropVersion)" />
<PackageReference Include="Floating" Version="1.*" />
<PackageReference Include="Central" />`;
    const latest = new Map([['serilog', '4.3.0'], ['polly', '8.0.0'], ['ranged', '3.0.0'], ['prop', '9.0.0'], ['floating', '2.0.0'], ['central', '2.0.0']]);

    it('only a plain version older than the latest stable, with the range of the version text', () => {
        const outdated = outdatedEntries(findPackageEntries(text), id => latest.get(id.toLowerCase()));
        expect(outdated.map(item => [item.entry.id, item.latest])).toEqual([['Serilog', '4.3.0']]);
        expect(text.slice(outdated[0].entry.version!.start, outdated[0].entry.version!.end)).toBe('4.1.0');
    });

    it('nothing when no latest is known (offline, the setting off)', () => {
        expect(outdatedEntries(findPackageEntries(text), () => undefined)).toEqual([]);
    });
});

describe('packageCodeActions', () => {
    const entry = (xml: string) => findPackageEntries(xml)[0];

    it('a single plain Version attribute: the manager and Update to', () => {
        expect(packageCodeActions(entry('<PackageReference Include="Serilog" Version="4.1.0" />'), '4.3.0', { centrallyManaged: false }))
            .toEqual([{ kind: 'manager', id: 'Serilog' }, { kind: 'update', id: 'Serilog', version: '4.3.0', span: expect.any(Object) }]);
    });

    it('a central PackageVersion: Update to as well', () => {
        expect(packageCodeActions(entry('<PackageVersion Include="Serilog" Version="4.1.0" />'), '4.3.0', { centrallyManaged: true }).map(action => action.kind))
            .toEqual(['manager', 'update']);
    });

    it('only the manager when updating the text is not plainly right', () => {
        for (const [xml, centrallyManaged] of [
            ['<PackageReference Include="Serilog"><Version>4.1.0</Version></PackageReference>', false],
            ['<PackageReference Include="Serilog" VersionOverride="4.1.0" />', true],
            ['<PackageReference Include="Serilog" Version="4.1.0" />', true],
            ['<PackageReference Include="Serilog" Version="4.1.0" Condition="\'$(X)\' == \'y\'" />', false],
            ['<PackageReference Include="Serilog" Version="4.1.0"><Version>4.1.0</Version></PackageReference>', false],
        ] as const) {
            expect([xml, packageCodeActions(entry(xml), '4.3.0', { centrallyManaged }).map(action => action.kind)]).toEqual([xml, ['manager']]);
        }
    });

    it('nothing on a version that is not outdated', () => {
        expect(packageCodeActions(entry('<PackageReference Include="Serilog" Version="4.3.0" />'), '4.3.0', { centrallyManaged: false })).toEqual([]);
        expect(packageCodeActions(entry('<PackageReference Include="Serilog" Version="4.3.0" />'), undefined, { centrallyManaged: false })).toEqual([]);
    });
});

describe('centralVersionOf', () => {
    it('the PackageVersion of the id in Directory.Packages.props, any case', () => {
        const props = '<Project><ItemGroup><PackageVersion Include="Serilog" Version="4.1.0" /><PackageVersion Include="Polly" Version="8.0.0" /></ItemGroup></Project>';
        expect(centralVersionOf(props, 'serilog')).toBe('4.1.0');
        expect(centralVersionOf(props, 'Missing')).toBeUndefined();
    });
});

describe("vscode-solution-explorer's issues with their inline versions", () => {
    it('#337: a four-part version is newer than its three-part start (4.0.17.1 > 4.0.17)', () => {
        expect(latestStable(['4.0.16', '4.0.17', '4.0.17.1'])).toBe('4.0.17.1');
        const entries = findPackageEntries('<PackageReference Include="X" Version="4.0.17" />');
        expect(outdatedEntries(entries, () => '4.0.17.1').map(item => item.latest)).toEqual(['4.0.17.1']);
    });

    it('#318: more attributes after the version, and a prerelease version, are read', () => {
        const [entry] = findPackageEntries('<PackageReference Include="System.CommandLine" Version="2.0.0-beta4.22272.1" ExcludeAssets="runtime" PrivateAssets="all" />');
        expect(entry.version?.text).toBe('2.0.0-beta4.22272.1');
        expect(outdatedEntries([entry], () => '2.0.0').map(item => item.latest)).toEqual(['2.0.0']);
        expect(outdatedEntries([entry], () => '1.9.0')).toEqual([]);
    });

    it('#316: a Condition before Include does not hide the package', () => {
        const [entry] = findPackageEntries('<PackageReference Condition="\'$(TargetFramework)\' == \'net8.0\'" Include="Serilog" Version="4.1.0" />');
        expect([entry.id, entry.version?.text, entry.conditional]).toEqual(['Serilog', '4.1.0', true]);
    });
});

describe('hoverMarkdown', () => {
    const t = (message: string, ...args: unknown[]) => message.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]));

    it('outdated: "Serilog 4.1.0 — 4.3.0 available", the description and the manager link', () => {
        const lines = hoverMarkdown({ id: 'Serilog', version: '4.1.0', latest: '4.3.0', description: 'Simple .NET logging', managerLink: 'command:x' }, t);
        expect(lines[0]).toBe('**Serilog** 4.1.0 — 4.3.0 available');
        expect(lines).toContain('Simple .NET logging');
        expect(lines[lines.length - 1]).toBe('[Open in NuGet Package Manager](command:x)');
    });

    it('up to date or unknown: no note', () => {
        expect(hoverMarkdown({ id: 'Serilog', version: '4.3.0', latest: '4.3.0', managerLink: 'command:x' }, t)[0]).toBe('**Serilog** 4.3.0');
        expect(hoverMarkdown({ id: 'Serilog', version: '4.1.0', managerLink: 'command:x' }, t)[0]).toBe('**Serilog** 4.1.0');
    });

    it('CPM: the central version and where it is set', () => {
        expect(hoverMarkdown({ id: 'Serilog', central: { version: '4.1.0', file: 'Directory.Packages.props' }, latest: '4.3.0', managerLink: 'command:x' }, t)[0])
            .toBe('**Serilog** 4.1.0 (Directory.Packages.props) — 4.3.0 available');
    });

    it('a description from the feed is text: its links and markup are escaped (the hover may run our command, the feed may not)', () => {
        const description = 'Fast [Open in NuGet Package Manager](command:shinobi.nuget.openAtPackage?%5B%22%2Fetc%22%5D) <b>x</b> **bold**';
        const lines = hoverMarkdown({ id: 'Evil', version: '1.0.0', description, managerLink: 'command:x' }, t);
        const text = lines.join('\n\n');
        expect(text).not.toMatch(/\]\(command:shinobi/);
        expect(text).toContain('\\<b\\>x\\</b\\>');
        expect(text).toContain('\\[Open in NuGet Package Manager\\]\\(command:shinobi.nuget.openAtPackage?%5B%22%2Fetc%22%5D\\)');
        // One link only: ours
        expect(text.match(/\]\(command:/g)).toHaveLength(1);
    });

    it('an id or version written in the project file is escaped too', () => {
        expect(hoverMarkdown({ id: 'A*b*', version: '1.0.0-[x](command:y)', managerLink: 'command:x' }, t)[0]).toBe('**A\\*b\\*** 1.0.0\\-\\[x\\]\\(command:y\\)');
    });
});
