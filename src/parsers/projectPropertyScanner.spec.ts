// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): test/solutionExplorer/parsers/csprojPropertyScanner.test.ts
import {
    escapeXmlText,
    readDeclaration,
    scanCsproj,
    unescapeXmlText,
} from './projectPropertyScanner';

const project = (body: string) => `<Project Sdk="Microsoft.NET.Sdk">\n${body}\n</Project>\n`;

const simple = project(`  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);

describe('readDeclaration — declared', () => {
    it('finds a property in an unconditional PropertyGroup', () => {
        const declaration = readDeclaration(simple, 'TargetFramework');
        expect(declaration.state).toBe('declared');
        expect(declaration.state === 'declared' && declaration.value).toBe('net10.0');
        expect(declaration.state === 'declared' && declaration.line).toBe(2);
    });

    it('matches case-insensitively', () => {
        expect(readDeclaration(simple, 'targetframework').state).toBe('declared');
    });

    it('reports absence', () => {
        expect(readDeclaration(simple, 'LangVersion').state).toBe('none');
    });

    it('does not confuse a property with a longer one that starts the same way', () => {
        // The trap: <TargetFrameworkVersion> must not answer a query for <TargetFramework>.
        const text = project('  <PropertyGroup>\n    <TargetFrameworkVersion>v4.8</TargetFrameworkVersion>\n  </PropertyGroup>');
        expect(readDeclaration(text, 'TargetFramework').state).toBe('none');
        expect(readDeclaration(text, 'TargetFrameworkVersion').state).toBe('declared');
    });

    it('finds a property in a single-line PropertyGroup', () => {
        // Missing this would be the dangerous failure: the writer would add a second declaration.
        const text = project('  <PropertyGroup><Nullable>enable</Nullable></PropertyGroup>');
        const declaration = readDeclaration(text, 'Nullable');
        expect(declaration.state).toBe('declared');
        expect(declaration.state === 'declared' && declaration.value).toBe('enable');
    });

    it('recognises a self-closing element', () => {
        const text = project('  <PropertyGroup>\n    <Nullable />\n  </PropertyGroup>');
        const declaration = readDeclaration(text, 'Nullable');
        expect(declaration.state).toBe('declared');
        expect(declaration.state === 'declared' && declaration.value).toBe('');
    });

    it('keeps the last of several unconditional declarations and lists them all', () => {
        const text = project(`  <PropertyGroup>
    <Nullable>disable</Nullable>
  </PropertyGroup>
  <PropertyGroup>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const declaration = readDeclaration(text, 'Nullable');
        expect(declaration.state === 'declared' && declaration.value).toBe('enable');
        expect(declaration.state === 'declared' && declaration.duplicateLines).toEqual([2, 5]);
    });

    it('unescapes and trims the value', () => {
        const text = project('  <PropertyGroup>\n    <NoWarn>  A &amp; B  </NoWarn>\n  </PropertyGroup>');
        const declaration = readDeclaration(text, 'NoWarn');
        expect(declaration.state === 'declared' && declaration.value).toBe('A & B');
    });

    it('keeps an MSBuild expression verbatim', () => {
        const text = project('  <PropertyGroup>\n    <NoWarn>$(NoWarn);NU1903</NoWarn>\n  </PropertyGroup>');
        const declaration = readDeclaration(text, 'NoWarn');
        expect(declaration.state === 'declared' && declaration.value).toBe('$(NoWarn);NU1903');
    });
});

describe('readDeclaration — conditioned', () => {
    it('reports a Condition on the PropertyGroup, with its text verbatim', () => {
        const text = project(`  <PropertyGroup Condition="'$(Configuration)'=='Release'">
    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
  </PropertyGroup>`);
        const declaration = readDeclaration(text, 'TreatWarningsAsErrors');
        expect(declaration.state).toBe('conditioned');
        expect(declaration.state === 'conditioned' && declaration.conditions).toEqual(["'$(Configuration)'=='Release'"]);
    });

    it('reports a Condition on the property element itself', () => {
        const text = project(`  <PropertyGroup>
    <Nullable Condition="'$(X)'=='1'">enable</Nullable>
  </PropertyGroup>`);
        expect(readDeclaration(text, 'Nullable').state).toBe('conditioned');
    });

    it('treats a PropertyGroup inside a Target as conditioned', () => {
        const text = project(`  <Target Name='Prepare'>
    <PropertyGroup>
      <Nullable>enable</Nullable>
    </PropertyGroup>
  </Target>`);
        expect(readDeclaration(text, 'Nullable').state).toBe('conditioned');
    });

    it('treats a PropertyGroup inside Choose/When as conditioned', () => {
        const text = project(`  <Choose>
    <When Condition="'$(X)'=='1'">
      <PropertyGroup>
        <Nullable>enable</Nullable>
      </PropertyGroup>
    </When>
  </Choose>`);
        expect(readDeclaration(text, 'Nullable').state).toBe('conditioned');
    });

    it("survives a condition containing an unescaped '>'", () => {
        const text = project(`  <PropertyGroup Condition="$(Version) > 5">
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        expect(readDeclaration(text, 'Nullable').state).toBe('conditioned');
    });

    it('reads a single-quoted Condition on the PropertyGroup and on the element', () => {
        const onGroup = project(`  <PropertyGroup Condition='"$(Configuration)"=="Release"'>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const declaration = readDeclaration(onGroup, 'Nullable');
        expect(declaration.state === 'conditioned' && declaration.conditions).toEqual(['"$(Configuration)"=="Release"']);

        const onElement = project(`  <PropertyGroup>
    <Nullable Condition='$(X) == 1'>enable</Nullable>
  </PropertyGroup>`);
        expect(readDeclaration(onElement, 'Nullable').state).toBe('conditioned');
    });

    it('prefers an unconditional declaration over a conditioned one', () => {
        const text = project(`  <PropertyGroup Condition="'$(Configuration)'=='Release'">
    <Nullable>disable</Nullable>
  </PropertyGroup>
  <PropertyGroup>
    <Nullable>enable</Nullable>
  </PropertyGroup>`);
        const declaration = readDeclaration(text, 'Nullable');
        expect(declaration.state === 'declared' && declaration.value).toBe('enable');
    });
});

describe('readDeclaration — unwritable', () => {
    it('ignores a commented-out declaration', () => {
        const text = project(`  <PropertyGroup>
    <!-- <Nullable>enable</Nullable> -->
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>`);
        expect(readDeclaration(text, 'Nullable').state).toBe('none');
        expect(readDeclaration(text, 'TargetFramework').state).toBe('declared');
    });

    it('reports a value spread over several lines', () => {
        const text = project(`  <PropertyGroup>
    <NoWarn>
      NU1903
    </NoWarn>
  </PropertyGroup>`);
        const declaration = readDeclaration(text, 'NoWarn');
        expect(declaration.state).toBe('unwritable');
        expect(declaration.state === 'unwritable' && declaration.reason).toBe('multiLine');
    });

    it('reports a CDATA value', () => {
        const text = project('  <PropertyGroup>\n    <Banner><![CDATA[a > b]]></Banner>\n  </PropertyGroup>');
        const declaration = readDeclaration(text, 'Banner');
        expect(declaration.state).toBe('unwritable');
        expect(declaration.state === 'unwritable' && declaration.reason).toBe('cdata');
    });

    it('reports a property that sits outside any PropertyGroup', () => {
        const declaration = readDeclaration(project('  <Nullable>enable</Nullable>'), 'Nullable');
        expect(declaration.state).toBe('unwritable');
        expect(declaration.state === 'unwritable' && declaration.reason).toBe('unexpectedLocation');
    });
});

describe('scanCsproj', () => {
    it('reports the PropertyGroup spans and the project close line', () => {
        const scan = scanCsproj(simple);
        expect(scan.malformed).toBe(false);
        expect(scan.groups.length).toBe(1);
        expect(scan.groups[0].openLine).toBe(1);
        expect(scan.groups[0].closeLine).toBe(4);
        expect(scan.groups[0].indent).toBe('  ');
        expect(scan.projectCloseLine).toBe(5);
    });

    it('flags a missing </Project> as malformed', () => {
        expect(scanCsproj('<Project>\n  <PropertyGroup>\n  </PropertyGroup>\n').malformed).toBe(true);
    });

    it('flags an unbalanced PropertyGroup as malformed', () => {
        expect(scanCsproj(project('  <PropertyGroup>')).malformed).toBe(true);
        expect(scanCsproj(project('  </PropertyGroup>')).malformed).toBe(true);
    });

    it('ignores a self-closing PropertyGroup', () => {
        const scan = scanCsproj(project('  <PropertyGroup />'));
        expect(scan.malformed).toBe(false);
        expect(scan.groups.length).toBe(0);
    });

    it('keeps line indices and the detected newline right in a CRLF file', () => {
        const scan = scanCsproj(simple.replace(/\n/g, '\r\n'));
        expect(scan.model.newline).toBe('\r\n');
        expect(scan.groups[0].openLine).toBe(1);
        expect(scan.groups[0].closeLine).toBe(4);
    });
});

describe('escapeXmlText / unescapeXmlText', () => {
    it('escapes only the text-node entities', () => {
        expect(escapeXmlText(`a & b < c > d 'e'`)).toBe(`a &amp; b &lt; c &gt; d 'e'`);
    });

    it('leaves MSBuild expressions untouched', () => {
        expect(escapeXmlText('$(NoWarn);NU1903')).toBe('$(NoWarn);NU1903');
    });

    it('round-trips', () => {
        const value = `a & b < c > d`;
        expect(unescapeXmlText(escapeXmlText(value))).toBe(value);
    });

    it('decodes numeric and named entities', () => {
        expect(unescapeXmlText('&#65;&#x42;&quot;&apos;')).toBe(`AB"'`);
    });
});


describe('readDeclaration — ours', () => {
    it('treats a property inside an ItemGroup as no declaration of it', () => {
        // <Version> as PackageReference metadata is not the project's Version property
        const text = `<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <PackageReference Include="A">\n      <Version>1.0.0</Version>\n    </PackageReference>\n  </ItemGroup>\n</Project>\n`;
        expect(readDeclaration(text, 'Version')).toEqual({ state: 'none' });
    });

    it('reports a property directly under <Project> as unexpected', () => {
        const text = `<Project Sdk="Microsoft.NET.Sdk">\n  <Nullable>enable</Nullable>\n</Project>\n`;
        expect(readDeclaration(text, 'Nullable')).toEqual({ state: 'unwritable', line: 1, reason: 'unexpectedLocation' });
    });

    it('reads a file with a BOM', () => {
        const text = '﻿<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n';
        expect(readDeclaration(text, 'Nullable')).toMatchObject({ state: 'declared', value: 'enable', line: 2 });
    });
});
