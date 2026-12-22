// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): test/solutionExplorer/parsers/csprojPropertyWriter.test.ts
import { removeProperty, setProperty, setTargetFrameworks } from './projectPropertyWriter';
import { readDeclaration } from './projectPropertyScanner';
import { parseTargetFrameworks } from './targetFrameworks';

const project = (body: string) => `<Project Sdk="Microsoft.NET.Sdk">\n${body}\n</Project>\n`;

const simple = project(`  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);

describe('setProperty — updating an existing declaration', () => {
    it('replaces only the value', () => {
        const result = setProperty(simple, 'Nullable', 'disable');
        expect(result.outcome).toBe('updated');
        expect(result.text).toBe(simple.replace('<Nullable>enable</Nullable>', '<Nullable>disable</Nullable>'));
    });

    it('keeps indentation, attributes and a trailing comment on the line', () => {
        const text = project(`  <PropertyGroup>
\t\t<Nullable  xml:space="preserve">enable</Nullable>   <!-- keep me -->
  </PropertyGroup>`);
        const result = setProperty(text, 'Nullable', 'disable');
        expect(result.outcome).toBe('updated');
        expect(result.text).toMatch(/\t\t<Nullable {2}xml:space="preserve">disable<\/Nullable> {3}<!-- keep me -->/);
    });

    it('preserves CRLF line endings', () => {
        const crlf = simple.replace(/\n/g, '\r\n');
        const result = setProperty(crlf, 'Nullable', 'disable');
        expect(result.outcome).toBe('updated');
        expect(!/[^\r]\n/.test(result.text)).toBeTruthy();
    });

    it('edits the last unconditional declaration and reports the duplicates', () => {
        const text = project(`  <PropertyGroup>
    <Nullable>disable</Nullable>
  </PropertyGroup>
  <PropertyGroup>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const result = setProperty(text, 'Nullable', 'annotations');
        expect(result.duplicateLines).toEqual([2, 5]);
        expect(result.text).toMatch(/<Nullable>disable<\/Nullable>/);
        expect(result.text).toMatch(/<Nullable>annotations<\/Nullable>/);
    });

    it('gives a self-closing element a body, keeping its attributes', () => {
        const text = project(`  <PropertyGroup>\n    <Nullable xml:space="preserve" />\n  </PropertyGroup>`);
        const result = setProperty(text, 'Nullable', 'enable');
        expect(result.outcome).toBe('updated');
        expect(result.text).toMatch(/<Nullable xml:space="preserve">enable<\/Nullable>/);
    });

    it('returns the input byte-identically when the value already matches', () => {
        const result = setProperty(simple, 'Nullable', 'enable');
        expect(result.outcome).toBe('unchanged');
        expect(result.text).toBe(simple);
    });

    it('treats surrounding whitespace in the file as the same value', () => {
        const text = project('  <PropertyGroup>\n    <Nullable> enable </Nullable>\n  </PropertyGroup>');
        const result = setProperty(text, 'Nullable', 'enable');
        expect(result.outcome).toBe('unchanged');
        expect(result.text).toBe(text);
    });

    it('escapes the value', () => {
        const result = setProperty(simple, 'Nullable', `a & b < c > d`);
        expect(result.text).toMatch(/<Nullable>a &amp; b &lt; c &gt; d<\/Nullable>/);
    });

    it('writes an MSBuild expression verbatim', () => {
        const result = setProperty(simple, 'NoWarn', '$(NoWarn);NU1903');
        expect(result.text).toMatch(/<NoWarn>\$\(NoWarn\);NU1903<\/NoWarn>/);
    });

    it('leaves an existing declaration alone with insertOnly', () => {
        const result = setProperty(simple, 'Nullable', 'disable', { insertOnly: true });
        expect(result.outcome).toBe('unchanged');
        expect(result.text).toBe(simple);
    });
});

describe('setProperty — inserting', () => {
    it('adds the property to the first unconditional group, matching sibling indentation', () => {
        const result = setProperty(simple, 'LangVersion', 'latest');
        expect(result.outcome).toBe('inserted');
        expect(result.text).toMatch(/\n {4}<LangVersion>latest<\/LangVersion>\n {2}<\/PropertyGroup>/);
        expect(readDeclaration(result.text, 'LangVersion').state).toBe('declared');
    });

    it("uses the group's own indentation when it has no children yet", () => {
        const result = setProperty(project('    <PropertyGroup>\n    </PropertyGroup>'), 'Nullable', 'enable');
        expect(result.text).toMatch(/\n {6}<Nullable>enable<\/Nullable>\n {4}<\/PropertyGroup>/);
    });

    it('appends inside a single-line group instead of breaking it apart', () => {
        const text = project('  <PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup>');
        const result = setProperty(text, 'Nullable', 'enable');
        expect(result.outcome).toBe('inserted');
        expect(result.text).toMatch(/<PropertyGroup><TargetFramework>net10\.0<\/TargetFramework><Nullable>enable<\/Nullable><\/PropertyGroup>/);
    });

    it('skips a conditioned group and creates one of its own', () => {
        const text = project(`  <PropertyGroup Condition="'$(Configuration)'=='Release'">
    <Optimize>true</Optimize>
  </PropertyGroup>`);
        const result = setProperty(text, 'Nullable', 'enable');
        expect(result.outcome).toBe('createdGroup');
        expect(result.text).toMatch(/ {2}<PropertyGroup>\n {4}<Nullable>enable<\/Nullable>\n {2}<\/PropertyGroup>\n<\/Project>/);
        expect(readDeclaration(result.text, 'Optimize').state).toBe('conditioned');
    });

    it('creates a PropertyGroup before </Project> when the file has none', () => {
        const result = setProperty('<Project Sdk="Microsoft.NET.Sdk">\n</Project>\n', 'Nullable', 'enable');
        expect(result.outcome).toBe('createdGroup');
        expect(result.text).toBe('<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n');
    });

    it('keeps CRLF when creating a group', () => {
        const result = setProperty('<Project Sdk="Microsoft.NET.Sdk">\r\n</Project>\r\n', 'Nullable', 'enable');
        expect(!/[^\r]\n/.test(result.text)).toBeTruthy();
    });
});

describe('setProperty — refusals', () => {
    const assertRefused = (result: { outcome: string; text: string }, expected: string, input: string) => {
        expect(result.outcome).toBe(expected);
        expect(result.text).toBe(input);
    };

    it('refuses a value containing a newline', () => {
        assertRefused(setProperty(simple, 'Nullable', 'a\nb'), 'refusedInvalidValue', simple);
    });

    it('refuses when only a conditioned declaration exists, naming the condition', () => {
        const text = project(`  <PropertyGroup Condition="'$(Configuration)'=='Release'">
    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
  </PropertyGroup>`);
        const result = setProperty(text, 'TreatWarningsAsErrors', 'false');
        assertRefused(result, 'refusedConditioned', text);
        expect(result.blockingConditions).toEqual(["'$(Configuration)'=='Release'"]);
    });

    it('refuses when the only declaration has a single-quoted Condition', () => {
        const text = project(`  <PropertyGroup>
    <TreatWarningsAsErrors Condition='$(CI) == true'>true</TreatWarningsAsErrors>
  </PropertyGroup>`);
        const result = setProperty(text, 'TreatWarningsAsErrors', 'false');
        assertRefused(result, 'refusedConditioned', text);
        expect(result.blockingConditions).toEqual(['$(CI) == true']);
    });

    it('refuses a multi-line value', () => {
        const text = project('  <PropertyGroup>\n    <NoWarn>\n      NU1903\n    </NoWarn>\n  </PropertyGroup>');
        assertRefused(setProperty(text, 'NoWarn', 'NU1903'), 'refusedMultiLine', text);
    });

    it('refuses a CDATA value', () => {
        const text = project('  <PropertyGroup>\n    <Banner><![CDATA[a > b]]></Banner>\n  </PropertyGroup>');
        assertRefused(setProperty(text, 'Banner', 'plain'), 'refusedMultiLine', text);
    });

    it('refuses a malformed file', () => {
        const unbalanced = project('  <PropertyGroup>');
        assertRefused(setProperty(unbalanced, 'Nullable', 'enable'), 'refusedMalformed', unbalanced);

        const noClose = '<Project Sdk="Microsoft.NET.Sdk">\n';
        assertRefused(setProperty(noClose, 'Nullable', 'enable'), 'refusedMalformed', noClose);
    });

    it('refuses a property sitting outside any PropertyGroup rather than adding a second one', () => {
        const text = project('  <Nullable>enable</Nullable>');
        assertRefused(setProperty(text, 'Nullable', 'disable'), 'refusedMalformed', text);
    });

    it('ignores a commented-out declaration and inserts a real one', () => {
        const text = project('  <PropertyGroup>\n    <!-- <Nullable>enable</Nullable> -->\n  </PropertyGroup>');
        const result = setProperty(text, 'Nullable', 'disable');
        expect(result.outcome).toBe('inserted');
        expect(result.text).toMatch(/<!-- <Nullable>enable<\/Nullable> -->/);
        expect(readDeclaration(result.text, 'Nullable').state === 'declared').toBe(true);
    });
});

describe('removeProperty', () => {
    it('removes the element and leaves its siblings', () => {
        const result = removeProperty(simple, 'Nullable');
        expect(result.outcome).toBe('removed');
        expect(result.text).toBe(project('  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>'));
    });

    it('drops the PropertyGroup it emptied', () => {
        const text = project(`  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <PropertyGroup>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const result = removeProperty(text, 'Nullable');
        expect(result.text).toBe(project('  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>'));
    });

    it('leaves a group the author had already left empty', () => {
        const text = project(`  <PropertyGroup>
  </PropertyGroup>
  <PropertyGroup>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const result = removeProperty(text, 'Nullable');
        expect(result.text).toBe(project('  <PropertyGroup>\n  </PropertyGroup>'));
    });

    it('removes every unconditional duplicate', () => {
        const text = project(`  <PropertyGroup>
    <Nullable>disable</Nullable>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const result = removeProperty(text, 'Nullable');
        expect(readDeclaration(result.text, 'Nullable').state).toBe('none');
        expect(readDeclaration(result.text, 'TargetFramework').state).toBe('declared');
    });

    it('keeps a conditioned declaration', () => {
        const text = project(`  <PropertyGroup>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <PropertyGroup Condition="'$(Configuration)'=='Release'">
    <Nullable>disable</Nullable>
  </PropertyGroup>`);
        const result = removeProperty(text, 'Nullable');
        expect(readDeclaration(result.text, 'Nullable').state).toBe('conditioned');
    });

    it('refuses when only a conditioned declaration exists', () => {
        const text = project(`  <PropertyGroup Condition="'$(X)'=='1'">
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const result = removeProperty(text, 'Nullable');
        expect(result.outcome).toBe('refusedConditioned');
        expect(result.text).toBe(text);
    });

    it('reports unchanged when the property is absent', () => {
        const result = removeProperty(simple, 'LangVersion');
        expect(result.outcome).toBe('unchanged');
        expect(result.text).toBe(simple);
    });

    it('removes only the element when it shares its line', () => {
        const text = project('  <PropertyGroup><Nullable>enable</Nullable><LangVersion>latest</LangVersion></PropertyGroup>');
        const result = removeProperty(text, 'Nullable');
        expect(result.text).toMatch(/<PropertyGroup><LangVersion>latest<\/LangVersion><\/PropertyGroup>/);
    });

    it('preserves CRLF', () => {
        const crlf = simple.replace(/\n/g, '\r\n');
        const result = removeProperty(crlf, 'Nullable');
        expect(!/[^\r]\n/.test(result.text)).toBeTruthy();
    });
});

describe('setTargetFrameworks', () => {
    it('switches from TargetFramework to TargetFrameworks', async () => {
        const result = setTargetFrameworks(simple, ['net9.0', 'net10.0']);
        expect(readDeclaration(result.text, 'TargetFramework').state).toBe('none');
        expect(await parseTargetFrameworks(result.text)).toEqual(['net9.0', 'net10.0']);
    });

    it('switches back to the singular tag', async () => {
        const multi = project('  <PropertyGroup>\n    <TargetFrameworks>net9.0;net10.0</TargetFrameworks>\n  </PropertyGroup>');
        const result = setTargetFrameworks(multi, ['net10.0']);
        expect(readDeclaration(result.text, 'TargetFrameworks').state).toBe('none');
        expect(await parseTargetFrameworks(result.text)).toEqual(['net10.0']);
    });

    it('switches the tag on its own line, both ways: nothing else of the file changes', () => {
        const multi = setTargetFrameworks(simple, ['net9.0', 'net10.0']);
        expect(multi.text).toBe(simple.replace('<TargetFramework>net10.0</TargetFramework>', '<TargetFrameworks>net9.0;net10.0</TargetFrameworks>'));
        const back = setTargetFrameworks(multi.text, ['net10.0']);
        expect(back.text).toBe(simple);
        // CRLF and a tab-indented file the same
        const crlf = simple.replace(/\n/g, '\r\n').replace(/ {4}/g, '\t\t').replace(/ {2}/g, '\t');
        expect(setTargetFrameworks(crlf, ['net8.0', 'net10.0']).text).toBe(crlf.replace('<TargetFramework>net10.0</TargetFramework>', '<TargetFrameworks>net8.0;net10.0</TargetFrameworks>'));
    });

    it('round-trips through the reader', async () => {
        for (const frameworks of [['net10.0'], ['net8.0', 'net9.0', 'net10.0']]) {
            const result = setTargetFrameworks(simple, frameworks);
            expect(await parseTargetFrameworks(result.text)).toEqual(frameworks);
        }
    });

    it('adds the property when the project declares neither tag', async () => {
        const bare = project('  <PropertyGroup>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>');
        const result = setTargetFrameworks(bare, ['net10.0']);
        expect(result.outcome).toBe('inserted');
        expect(await parseTargetFrameworks(result.text)).toEqual(['net10.0']);
    });

    it('refuses atomically when either tag is conditioned', () => {
        const text = project(`  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <PropertyGroup Condition="'$(Multi)'=='true'">
    <TargetFrameworks>net9.0;net10.0</TargetFrameworks>
  </PropertyGroup>`);
        const result = setTargetFrameworks(text, ['net9.0', 'net10.0']);
        expect(result.outcome).toBe('refusedConditioned');
        expect(result.text).toBe(text);
    });

    it('refuses an empty framework list', () => {
        expect(setTargetFrameworks(simple, []).outcome).toBe('refusedInvalidValue');
        expect(setTargetFrameworks(simple, ['  ']).outcome).toBe('refusedInvalidValue');
    });
});

describe('setProperty — ours', () => {
    it('keeps a BOM', () => {
        const result = setProperty('﻿' + simple, 'Nullable', 'disable');
        expect(result.text.startsWith('﻿<Project')).toBe(true);
    });

    it('inserts into a project file that ends without a newline', () => {
        const text = simple.trimEnd();
        const result = setProperty(text, 'LangVersion', 'latest');
        expect(result.outcome).toBe('inserted');
        expect(result.text.endsWith('</Project>')).toBe(true);
        expect(readDeclaration(result.text, 'LangVersion')).toMatchObject({ state: 'declared', value: 'latest' });
    });

    it('ignores item metadata of the same name and inserts a property', () => {
        const text = project(`  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Foo"><Version>1.2.3</Version></PackageReference>
  </ItemGroup>`);
        const result = setProperty(text, 'Version', '2.0.0');
        expect(result.outcome).toBe('inserted');
        expect(result.text).toBe(
            text.replace(
                '    <TargetFramework>net10.0</TargetFramework>\n',
                '    <TargetFramework>net10.0</TargetFramework>\n    <Version>2.0.0</Version>\n',
            ),
        );
    });

    it('leaves item metadata of the same name alone when removing a property', () => {
        const text = project(`  <PropertyGroup>
    <Version>2.0.0</Version>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Foo"><Version>1.2.3</Version></PackageReference>
  </ItemGroup>`);
        expect(removeProperty(text, 'Version').text).toBe(
            project(`  <ItemGroup>
    <PackageReference Include="Foo"><Version>1.2.3</Version></PackageReference>
  </ItemGroup>`),
        );
        const onlyMetadata = project(`  <ItemGroup>
    <PackageReference Include="Foo"><Version>1.2.3</Version></PackageReference>
  </ItemGroup>`);
        const result = removeProperty(onlyMetadata, 'Version');
        expect(result.outcome).toBe('unchanged');
        expect(result.text).toBe(onlyMetadata);
    });
});
