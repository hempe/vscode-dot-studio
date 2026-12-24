import { addProjectName, declaredNames, removeProjectName, renameProjectName } from '../../../parsers/projectConfigurationEdits';

const SDK = [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '',
    '    <PropertyGroup>',
    '        <TargetFramework>net10.0</TargetFramework>',
    '        <!-- the app -->',
    '        <Nullable>enable</Nullable>',
    '    </PropertyGroup>',
    '',
    '    <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Debug|AnyCPU\'">',
    '        <DefineConstants>$(DefineConstants);TRACE_DEBUG</DefineConstants>',
    '    </PropertyGroup>',
    '',
    '    <PropertyGroup Condition=" \'$(Configuration)\' == \'Release\' ">',
    '        <Optimize>true</Optimize>',
    '    </PropertyGroup>',
    '',
    '</Project>',
    '',
].join('\r\n');

describe('declaredNames', () => {
    it('reads the declared lists, Any CPU spelled as the solution spells it', () => {
        const text = '<Project><PropertyGroup><Configurations>Debug;Release;Staging</Configurations><Platforms>AnyCPU; x64</Platforms></PropertyGroup></Project>';
        expect(declaredNames(text)).toEqual({ configurations: ['Debug', 'Release', 'Staging'], platforms: ['Any CPU', 'x64'] });
    });

    it('defaults to Debug, Release and Any CPU', () => {
        expect(declaredNames(SDK)).toEqual({ configurations: ['Debug', 'Release'], platforms: ['Any CPU'] });
    });
});

describe('addProjectName', () => {
    it('adds <Platforms> with the implicit AnyCPU and the new one, keeping the rest of the file byte for byte', () => {
        const result = addProjectName(SDK, 'platform', 'x64');
        expect(result).toContain('        <Platforms>AnyCPU;x64</Platforms>\r\n    </PropertyGroup>');
        expect(result.replace('        <Platforms>AnyCPU;x64</Platforms>\r\n', '')).toBe(SDK);
    });

    it('appends to a declared list in place', () => {
        const text = SDK.replace('<Nullable>enable</Nullable>', '<Nullable>enable</Nullable>\r\n        <Platforms>AnyCPU</Platforms>');
        expect(addProjectName(text, 'platform', 'ARM64')).toBe(text.replace('<Platforms>AnyCPU</Platforms>', '<Platforms>AnyCPU;ARM64</Platforms>'));
    });

    it('writes Any CPU as MSBuild spells it', () => {
        const text = SDK.replace('<Nullable>enable</Nullable>', '<Nullable>enable</Nullable>\r\n        <Platforms>x64</Platforms>');
        expect(addProjectName(text, 'platform', 'Any CPU')).toContain('<Platforms>x64;AnyCPU</Platforms>');
    });

    it('copies the property groups that name the source platform, right after each, with the condition changed', () => {
        const result = addProjectName(SDK, 'platform', 'x64', 'Any CPU');
        expect(result).toContain([
            '    <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Debug|AnyCPU\'">',
            '        <DefineConstants>$(DefineConstants);TRACE_DEBUG</DefineConstants>',
            '    </PropertyGroup>',
            '    <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Debug|x64\'">',
            '        <DefineConstants>$(DefineConstants);TRACE_DEBUG</DefineConstants>',
            '    </PropertyGroup>',
            '',
        ].join('\r\n'));
        // A group that does not name a platform applies to the new one already
        expect(result.match(/<Optimize>/g)).toHaveLength(1);
    });

    it('does not copy without a source (<Empty>)', () => {
        expect(addProjectName(SDK, 'platform', 'x64').match(/DefineConstants>/g)).toHaveLength(2);
    });

    it('does not copy a group the new name already has', () => {
        const own = '    <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Debug|x64\'">\r\n        <Foo>1</Foo>\r\n    </PropertyGroup>\r\n</Project>';
        const result = addProjectName(SDK.replace('</Project>', own), 'platform', 'x64', 'Any CPU');
        expect(result.match(/Debug\|x64/g)).toHaveLength(1);
        expect(result).toContain('<Platforms>AnyCPU;x64</Platforms>');
    });

    it('adds a configuration with <Configurations> and copies its groups', () => {
        const result = addProjectName(SDK, 'configuration', 'Staging', 'Release');
        expect(result).toContain('<Configurations>Debug;Release;Staging</Configurations>');
        expect(result).toContain('<PropertyGroup Condition=" \'$(Configuration)\' == \'Staging\' ">\r\n        <Optimize>true</Optimize>');
        expect(result.match(/<Optimize>/g)).toHaveLength(2);
    });

    it('refuses a name the project has, and an invalid one', () => {
        expect(() => addProjectName(SDK, 'platform', 'anycpu')).toThrow('already');
        expect(() => addProjectName(SDK, 'configuration', 'debug')).toThrow('already');
        expect(() => addProjectName(SDK, 'platform', 'a;b')).toThrow('invalid');
        expect(() => addProjectName(SDK, 'platform', ' ')).toThrow('invalid');
    });

    it('refuses a list it cannot edit (declared under a condition)', () => {
        const text = SDK.replace('<DefineConstants>', '<Platforms>AnyCPU</Platforms><DefineConstants>');
        expect(() => addProjectName(text, 'platform', 'x64')).toThrow();
    });
});

describe('renameProjectName', () => {
    it('renames in the list and in the conditions', () => {
        const withX64 = addProjectName(SDK, 'platform', 'x64', 'Any CPU');
        const result = renameProjectName(withX64, 'platform', 'x64', 'ARM64');
        expect(result).toContain('<Platforms>AnyCPU;ARM64</Platforms>');
        expect(result).toContain('Condition="\'$(Configuration)|$(Platform)\'==\'Debug|ARM64\'"');
        expect(result).not.toContain('x64');
    });

    it('renames a configuration everywhere a condition compares it', () => {
        const result = renameProjectName(SDK, 'configuration', 'Debug', 'Dev');
        expect(result).toContain('<Configurations>Dev;Release</Configurations>');
        expect(result).toContain('==\'Dev|AnyCPU\'');
    });

    it('refuses a name the project already has', () => {
        expect(() => renameProjectName(SDK, 'configuration', 'Debug', 'release')).toThrow('already');
    });
});

describe('removeProjectName', () => {
    it('takes it out of the list and drops the groups only for it', () => {
        const withX64 = addProjectName(SDK, 'platform', 'x64', 'Any CPU');
        expect(removeProjectName(withX64, 'platform', 'x64')).toBe(SDK.replace('<Nullable>enable</Nullable>', '<Nullable>enable</Nullable>\r\n        <Platforms>AnyCPU</Platforms>'));
    });

    it('refuses to remove the last one', () => {
        expect(() => removeProjectName(SDK, 'platform', 'Any CPU')).toThrow('last');
        const one = removeProjectName(SDK, 'configuration', 'Release');
        expect(one).toContain('<Configurations>Debug</Configurations>');
        expect(one).not.toContain('Optimize');
        expect(() => removeProjectName(one, 'configuration', 'Debug')).toThrow('last');
    });

    it('refuses a name the project does not have', () => {
        expect(() => removeProjectName(SDK, 'platform', 'x86')).toThrow();
    });
});
