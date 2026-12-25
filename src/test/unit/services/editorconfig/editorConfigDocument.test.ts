import {
    applyEdits, effectiveEntries, parseEditorConfig, removeOptionEdits, sectionAppliesTo, setOptionEdits, splitSeverity, writableSection,
} from '../../../../services/editorconfig/editorConfigDocument';

const lines = (...text: string[]) => text.join('\n');

describe('parseEditorConfig', () => {
    test('reads root, sections, entries with their positions, ignores comments and inline comments', () => {
        const text = lines(
            '# top comment',
            'root = true',
            '',
            '[*]',
            'indent_style = space   # spaces',
            '',
            '; another comment',
            '[*.{cs,vb}]',
            'dotnet_style_qualification_for_field = false:suggestion',
            '',
        );
        const file = parseEditorConfig(text);
        expect(file.root).toBe(true);
        expect(file.sections.map(section => section.header)).toEqual(['*', '*.{cs,vb}']);
        const indent = file.sections[0].entries[0];
        expect(indent).toMatchObject({ key: 'indent_style', value: 'space' });
        expect(text.slice(indent.valueStart, indent.valueEnd)).toBe('space');
        expect(file.sections[1].entries[0].value).toBe('false:suggestion');
        expect(file.eol).toBe('\n');
    });

    test('keys are case-insensitive, `:` works as separator, CRLF is kept as the line end', () => {
        const file = parseEditorConfig('[*.cs]\r\nCSharp_Style_Var_Elsewhere : true\r\n');
        expect(file.eol).toBe('\r\n');
        expect(file.sections[0].entries[0]).toMatchObject({ key: 'csharp_style_var_elsewhere', value: 'true' });
    });

    test('a broken line is skipped, not fatal', () => {
        const file = parseEditorConfig(lines('[*.cs]', 'this is no entry', 'a = b'));
        expect(file.sections[0].entries.map(entry => entry.key)).toEqual(['a']);
    });
});

describe('sectionAppliesTo', () => {
    test.each([
        ['*', 'Program.cs', true],
        ['*.cs', 'Program.cs', true],
        ['*.{cs,vb}', 'Program.cs', true],
        ['*.{cs,vb}', 'Module.vb', true],
        ['*.vb', 'Program.cs', false],
        ['*.{cs,csx}', 'Program.cs', true],
        ['**.cs', 'Program.cs', true],
        ['*.md', 'Program.cs', false],
        ['*.[cC][sS]', 'Program.cs', true],
        ['{*.cs,*.vb}', 'Program.cs', true],
        ['{*.cs,*.vb}', 'Module.vb', true],
        ['{*.cs,*.md}', 'Module.vb', false],
    ])('[%s] applies to %s: %s', (header, file, expected) => {
        expect(sectionAppliesTo(header, file)).toBe(expected);
    });

    test('sections for one path or file name are not the folder\'s settings', () => {
        expect(sectionAppliesTo('src/Generated/*.cs', 'Program.cs')).toBe(false);
        expect(sectionAppliesTo('Program.cs', 'Program.cs')).toBe(false);
    });
});

describe('effectiveEntries', () => {
    test('the last section that applies to C# files wins', () => {
        const file = parseEditorConfig(lines('[*]', 'indent_size = 2', '[*.cs]', 'indent_size = 4', '[*.md]', 'indent_size = 8'));
        expect(effectiveEntries(file, 'Program.cs').get('indent_size')?.value).toBe('4');
    });
});

describe('splitSeverity', () => {
    test.each([
        ['true:suggestion', { value: 'true', severity: 'suggestion' }],
        ['when_on_single_line:warning', { value: 'when_on_single_line', severity: 'warning' }],
        ['false', { value: 'false', severity: undefined }],
        ['true : error', { value: 'true', severity: 'error' }],
        ['true:none', { value: 'true', severity: 'none' }],
        ['true:silent', { value: 'true', severity: 'silent' }],
    ])('%s', (text, expected) => {
        expect(splitSeverity(text)).toEqual(expected);
    });
});

describe('setOptionEdits (as Visual Studio\'s settings editor writes the file)', () => {
    test('an existing entry gets its new value; key, spacing and comment stay', () => {
        const text = lines('[*.cs]', '  csharp_style_var_elsewhere   =  false:silent   # team choice', 'other = 1', '');
        const result = applyEdits(text, setOptionEdits(text, 'csharp_style_var_elsewhere', 'true:warning', 'csharp'));
        expect(result).toBe(lines('[*.cs]', '  csharp_style_var_elsewhere   =  true:warning   # team choice', 'other = 1', ''));
    });

    test('a section like [{*.cs,*.vb}] is a section for C# files: its entry changes in place', () => {
        const text = lines('[{*.cs,*.vb}]', 'dotnet_style_readonly_field = false:silent', '');
        expect(applyEdits(text, setOptionEdits(text, 'dotnet_style_readonly_field', 'true:warning', 'dotnet'))).toBe(lines('[{*.cs,*.vb}]', 'dotnet_style_readonly_field = true:warning', ''));
        const other = lines('[{*.cs,*.vb}]', 'a = 1', '');
        expect(applyEdits(other, setOptionEdits(other, 'csharp_prefer_braces', 'true', 'csharp'))).toBe(lines('[{*.cs,*.vb}]', 'a = 1', 'csharp_prefer_braces = true', ''));
    });

    test('an option of all files (indent_size) set in [*] changes there, as Visual Studio does (all file types get it)', () => {
        const text = lines('[*]', 'indent_size = 2', '', '[*.cs]', 'a = 1', '');
        expect(applyEdits(text, setOptionEdits(text, 'indent_size', '4', 'any'))).toBe(lines('[*]', 'indent_size = 4', '', '[*.cs]', 'a = 1', ''));
    });

    test('the key is found ignoring case', () => {
        const text = lines('[*.cs]', 'CSHARP_STYLE_VAR_ELSEWHERE = false', '');
        expect(applyEdits(text, setOptionEdits(text, 'csharp_style_var_elsewhere', 'true', 'csharp'))).toBe(lines('[*.cs]', 'CSHARP_STYLE_VAR_ELSEWHERE = true', ''));
    });

    test('of two entries the effective (last) one changes', () => {
        const text = lines('[*]', 'indent_size = 2', '', '[*.cs]', 'indent_size = 3', '');
        expect(applyEdits(text, setOptionEdits(text, 'indent_size', '4', 'any'))).toBe(lines('[*]', 'indent_size = 2', '', '[*.cs]', 'indent_size = 4', ''));
    });

    test('an entry in a section for other files is not touched: the option is added for C# files', () => {
        const text = lines('[*.md]', 'indent_size = 2', '', '[*.cs]', 'a = b', '');
        expect(applyEdits(text, setOptionEdits(text, 'indent_size', '4', 'any'))).toBe(lines('[*.md]', 'indent_size = 2', '', '[*.cs]', 'a = b', 'indent_size = 4', ''));
    });

    test('a missing C# option goes after the last entry of the C# section, before blank lines and comments that follow', () => {
        const text = lines('root = true', '', '[*]', 'indent_style = space', '', '[*.cs]', 'csharp_style_var_elsewhere = false', '', '# Naming', '');
        const result = applyEdits(text, setOptionEdits(text, 'csharp_prefer_braces', 'true:warning', 'csharp'));
        expect(result).toBe(lines('root = true', '', '[*]', 'indent_style = space', '', '[*.cs]', 'csharp_style_var_elsewhere = false', 'csharp_prefer_braces = true:warning', '', '# Naming', ''));
    });

    test('a C# option prefers the C#-only section, a .NET option the section for C# and Visual Basic', () => {
        const text = lines('[*.cs]', 'a = 1', '', '[*.{cs,vb}]', 'b = 2', '');
        expect(applyEdits(text, setOptionEdits(text, 'csharp_prefer_braces', 'true:warning', 'csharp')))
            .toBe(lines('[*.cs]', 'a = 1', 'csharp_prefer_braces = true:warning', '', '[*.{cs,vb}]', 'b = 2', ''));
        expect(applyEdits(text, setOptionEdits(text, 'dotnet_style_readonly_field', 'true:suggestion', 'dotnet')))
            .toBe(lines('[*.cs]', 'a = 1', '', '[*.{cs,vb}]', 'b = 2', 'dotnet_style_readonly_field = true:suggestion', ''));
    });

    test('a missing option of all files goes where Visual Studio puts it: the last [*] or [*.{cs,vb}] section', () => {
        const text = lines('[*]', 'charset = utf-8', '', '[*.cs]', 'a = 1', '');
        expect(applyEdits(text, setOptionEdits(text, 'indent_size', '4', 'any'))).toBe(lines('[*]', 'charset = utf-8', 'indent_size = 4', '', '[*.cs]', 'a = 1', ''));
    });

    test('a .NET option goes into the C# section when there is none for both languages', () => {
        const text = lines('[*.cs]', 'a = 1', '');
        expect(applyEdits(text, setOptionEdits(text, 'dotnet_style_readonly_field', 'true:suggestion', 'dotnet'))).toBe(lines('[*.cs]', 'a = 1', 'dotnet_style_readonly_field = true:suggestion', ''));
    });

    test('a section without entries gets the option after its header', () => {
        const text = lines('[*.cs]', '', '[*.md]', 'x = 1', '');
        expect(applyEdits(text, setOptionEdits(text, 'csharp_prefer_braces', 'true', 'csharp'))).toBe(lines('[*.cs]', 'csharp_prefer_braces = true', '', '[*.md]', 'x = 1', ''));
    });

    test('without a section for C# files a new one is added at the end ([*.cs] for C#, [*.{cs,vb}] for .NET)', () => {
        const text = lines('root = true', '', '[*.md]', 'x = 1', '');
        expect(applyEdits(text, setOptionEdits(text, 'csharp_prefer_braces', 'true', 'csharp'))).toBe(lines('root = true', '', '[*.md]', 'x = 1', '', '[*.cs]', 'csharp_prefer_braces = true', ''));
        expect(applyEdits(text, setOptionEdits(text, 'dotnet_sort_system_directives_first', 'true', 'dotnet'))).toBe(lines('root = true', '', '[*.md]', 'x = 1', '', '[*.{cs,vb}]', 'dotnet_sort_system_directives_first = true', ''));
    });

    test('a file without a last line end, an empty file, CRLF', () => {
        expect(applyEdits('[*.md]\nx = 1', setOptionEdits('[*.md]\nx = 1', 'a', 'b', 'csharp'))).toBe('[*.md]\nx = 1\n\n[*.cs]\na = b\n');
        expect(applyEdits('', setOptionEdits('', 'a', 'b', 'csharp'))).toBe('[*.cs]\na = b\n');
        const crlf = '[*.cs]\r\nx = 1\r\n';
        expect(applyEdits(crlf, setOptionEdits(crlf, 'a', 'b', 'csharp'))).toBe('[*.cs]\r\nx = 1\r\na = b\r\n');
    });

    test('nothing changes when the value is the same', () => {
        const text = lines('[*.cs]', 'a = b', '');
        expect(setOptionEdits(text, 'a', 'b', 'csharp')).toEqual([]);
    });
});

describe('writableSection', () => {
    test('only sections for all files or by extension are written to', () => {
        const file = parseEditorConfig(lines('[src/**.cs]', 'a = 1', '[*.cs]', 'b = 2'));
        expect(writableSection(file, 'csharp')?.header).toBe('*.cs');
    });
});

describe('removeOptionEdits', () => {
    test('takes the option\'s lines out of the C# sections (any case, CRLF), other sections and lines stay', () => {
        const text = '[*.md]\r\ndotnet_diagnostic.CA1000.severity = error\r\n[*.cs]\r\na = 1\r\nDOTNET_DIAGNOSTIC.ca1000.severity = warning\r\nb = 2\r\n';
        expect(applyEdits(text, removeOptionEdits(text, 'dotnet_diagnostic.CA1000.severity'))).toBe('[*.md]\r\ndotnet_diagnostic.CA1000.severity = error\r\n[*.cs]\r\na = 1\r\nb = 2\r\n');
        expect(applyEdits('[*.cs]\nx = 1', removeOptionEdits('[*.cs]\nx = 1', 'x'))).toBe('[*.cs]\n');
        expect(removeOptionEdits('[*.cs]\na = 1\n', 'x')).toEqual([]);
    });
});
