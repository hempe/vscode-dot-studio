import { applyEdits, parseEditorConfig } from '../../../../services/editorconfig/editorConfigDocument';
import {
    analyzerRows, catalogLanguage, namingChangeEdits, namingRows, parseGlobalConfigRules, settingChange, settingRows,
    type CatalogNamingDefault, type CatalogSetting, type CatalogText, type EditorConfigLayer,
} from '../../../../services/editorconfig/editorConfigSettings';

const text = (en: string, zh = `${en} (zh)`): CatalogText => ({ en, 'zh-cn': zh, de: en, es: en, 'pt-br': en });
const lines = (...all: string[]) => all.join('\n');
const layer = (label: string, content: string): EditorConfigLayer => ({ label, file: parseEditorConfig(content) });

const VAR: CatalogSetting = {
    key: 'csharp_style_var_elsewhere', language: 'csharp', group: text("'var' preferences"), description: text('Elsewhere'), kind: 'bool',
    values: [{ value: 'true', label: text("Prefer 'var'") }, { value: 'false', label: text('Prefer explicit type') }],
    default: 'false', defaultSeverity: 'silent', rules: ['IDE0007', 'IDE0008'],
};
const BRACES: CatalogSetting = {
    key: 'csharp_prefer_braces', language: 'csharp', group: text('Code-block preferences'), description: text('Prefer braces'), kind: 'enum',
    values: [{ value: 'true', label: text('Yes') }, { value: 'false', label: text('No') }, { value: 'when_multiline', label: text('When on multiple lines') }],
    default: 'true', defaultSeverity: 'silent',
};
const TABS: CatalogSetting = {
    key: 'indent_style', language: 'any', group: text('Indentation and spacing'), description: text('Use Tabs'), kind: 'bool', trueValue: 'tab', falseValue: 'space', default: 'space',
};
const CAST: CatalogSetting = { key: 'csharp_space_after_cast', language: 'csharp', group: text('Spacing'), description: text('Insert space after cast'), kind: 'bool', default: 'false' };
const SIZE: CatalogSetting = {
    key: 'indent_size', language: 'any', group: text('Indentation and spacing'), description: text('Indentation Size'), kind: 'number',
    values: ['2', '4', '8'].map(value => ({ value, label: text(value, value) })), default: '4',
};
const brace = (flag: string, on: boolean): CatalogSetting => ({
    key: 'csharp_new_line_before_open_brace', language: 'csharp', group: text('New line preferences'), description: text(`Braces for ${flag}`), kind: 'flag', flag, default: String(on),
});
const BRACE_FLAGS = [brace('types', true), brace('methods,local_functions', true), brace('lambdas', true)];
const paren = (flag: string): CatalogSetting => ({
    key: 'csharp_space_between_parentheses', language: 'csharp', group: text('Spacing'), description: text(`Space in ${flag}`), kind: 'flag', flag, default: 'false',
});
const PAREN_FLAGS = [paren('expressions'), paren('type_casts'), paren('control_flow_statements')];

describe('catalogLanguage', () => {
    test.each([['zh-cn', 'zh-cn'], ['de', 'de'], ['de-ch', 'de'], ['pt-br', 'pt-br'], ['pt', 'en'], ['fr', 'en'], ['en', 'en'], ['es', 'es']])('%s -> %s', (vscode, expected) => {
        expect(catalogLanguage(vscode)).toBe(expected);
    });
});

describe('settingRows', () => {
    test('a code-style option not in any file shows its default value and severity, location empty, texts in the language', () => {
        const [row] = settingRows([VAR], [layer('.editorconfig', '')], 'zh-cn', false);
        expect(row).toMatchObject({
            id: 'csharp_style_var_elsewhere', group: "'var' preferences (zh)", description: 'Elsewhere (zh)', control: 'list', value: 'false', severity: 'silent', location: '',
        });
        expect(row.options).toEqual([{ value: 'true', label: "Prefer 'var' (zh)" }, { value: 'false', label: 'Prefer explicit type (zh)' }]);
    });

    test('the value and severity of the nearest file win; the location says which file', () => {
        const layers = [
            layer('../.editorconfig', lines('root = true', '[*.cs]', 'csharp_style_var_elsewhere = true:warning', 'csharp_prefer_braces = when_multiline:error')),
            layer('.editorconfig', lines('[*.cs]', 'csharp_style_var_elsewhere = false:suggestion')),
        ];
        const [variable, braces] = settingRows([VAR, BRACES], layers, 'en', false);
        expect(variable).toMatchObject({ value: 'false', severity: 'suggestion', location: '.editorconfig' });
        expect(braces).toMatchObject({ value: 'when_multiline', severity: 'error', location: '../.editorconfig' });
    });

    test('a value without a severity keeps the option\'s default severity', () => {
        const [row] = settingRows([VAR], [layer('.editorconfig', lines('[*.cs]', 'csharp_style_var_elsewhere = true'))], 'en', false);
        expect(row).toMatchObject({ value: 'true', severity: 'silent', location: '.editorconfig' });
    });

    test('a value the catalog does not list is shown as written', () => {
        const [row] = settingRows([BRACES], [layer('.editorconfig', lines('[*.cs]', 'csharp_prefer_braces = sometimes'))], 'en', false);
        expect(row.value).toBe('sometimes');
        expect(row.options.map(option => option.value)).toEqual(['true', 'false', 'when_multiline', 'sometimes']);
    });

    test('Whitespace: yes/no options are checkboxes (Use Tabs: indent_style = tab), numbers a list', () => {
        const rows = settingRows([TABS, CAST, SIZE], [layer('.editorconfig', lines('[*]', 'indent_style = tab', 'indent_size = 3'))], 'en', true);
        expect(rows.map(row => [row.id, row.control, row.value])).toEqual([
            ['indent_style', 'checkbox', 'true'], ['csharp_space_after_cast', 'checkbox', 'false'], ['indent_size', 'list', '3'],
        ]);
        expect(rows[0].severity).toBeUndefined();
    });

    test('a default can be given for the system (end_of_line)', () => {
        const [row] = settingRows([SIZE], [layer('.editorconfig', '')], 'en', true, { indent_size: '8' });
        expect(row).toMatchObject({ value: '8', location: '' });
    });

    test('list options: one checkbox per item; `all` and the defaults', () => {
        const none = settingRows(BRACE_FLAGS, [layer('.editorconfig', '')], 'en', true);
        expect(none.map(row => [row.id, row.value])).toEqual([
            ['csharp_new_line_before_open_brace#types', 'true'], ['csharp_new_line_before_open_brace#methods,local_functions', 'true'], ['csharp_new_line_before_open_brace#lambdas', 'true'],
        ]);
        const some = settingRows(BRACE_FLAGS, [layer('.editorconfig', lines('[*.cs]', 'csharp_new_line_before_open_brace = types, lambdas'))], 'en', true);
        expect(some.map(row => row.value)).toEqual(['true', 'false', 'true']);
        const all = settingRows(BRACE_FLAGS, [layer('.editorconfig', lines('[*.cs]', 'csharp_new_line_before_open_brace = all'))], 'en', true);
        expect(all.map(row => row.value)).toEqual(['true', 'true', 'true']);
    });
});

describe('settingChange', () => {
    const layers = [layer('.editorconfig', lines('[*.cs]', 'csharp_style_var_elsewhere = true:warning'))];

    test('a new value keeps the severity in effect; a new severity keeps the value (value:severity, as Visual Studio writes)', () => {
        expect(settingChange([VAR], layers, 'csharp_style_var_elsewhere', { value: 'false' })).toEqual({ key: 'csharp_style_var_elsewhere', value: 'false:warning', language: 'csharp' });
        expect(settingChange([VAR], layers, 'csharp_style_var_elsewhere', { severity: 'error' })).toEqual({ key: 'csharp_style_var_elsewhere', value: 'true:error', language: 'csharp' });
        expect(settingChange([BRACES], layers, 'csharp_prefer_braces', { severity: 'warning' })).toEqual({ key: 'csharp_prefer_braces', value: 'true:warning', language: 'csharp' });
    });

    test('Whitespace values are written plain; a checkbox writes its option\'s words', () => {
        expect(settingChange([TABS], layers, 'indent_style', { value: 'true' })).toEqual({ key: 'indent_style', value: 'tab', language: 'any' });
        expect(settingChange([TABS], layers, 'indent_style', { value: 'false' })).toEqual({ key: 'indent_style', value: 'space', language: 'any' });
        expect(settingChange([CAST], layers, 'csharp_space_after_cast', { value: 'true' })).toEqual({ key: 'csharp_space_after_cast', value: 'true', language: 'csharp' });
        expect(settingChange([CAST], layers, 'csharp_space_after_cast', { severity: 'error' })).toBeUndefined();
        expect(settingChange([CAST], layers, 'unknown_key', { value: 'true' })).toBeUndefined();
    });

    test('a list option: the item goes in or out, in the catalog\'s order; every item is `all`, none `none` (braces) or `false`', () => {
        const empty = [layer('.editorconfig', '')];
        expect(settingChange(BRACE_FLAGS, empty, 'csharp_new_line_before_open_brace#lambdas', { value: 'false' })?.value).toBe('types,methods,local_functions');
        const two = [layer('.editorconfig', lines('[*.cs]', 'csharp_new_line_before_open_brace = lambdas, types'))];
        expect(settingChange(BRACE_FLAGS, two, 'csharp_new_line_before_open_brace#methods,local_functions', { value: 'true' })?.value).toBe('all');
        const one = [layer('.editorconfig', lines('[*.cs]', 'csharp_new_line_before_open_brace = types'))];
        expect(settingChange(BRACE_FLAGS, one, 'csharp_new_line_before_open_brace#types', { value: 'false' })?.value).toBe('none');
        expect(settingChange(PAREN_FLAGS, empty, 'csharp_space_between_parentheses#type_casts', { value: 'true' })?.value).toBe('type_casts');
        const cast = [layer('.editorconfig', lines('[*.cs]', 'csharp_space_between_parentheses = type_casts'))];
        expect(settingChange(PAREN_FLAGS, cast, 'csharp_space_between_parentheses#type_casts', { value: 'false' })?.value).toBe('false');
    });

    test('a list item written by hand that the catalog does not know stays', () => {
        const odd = [layer('.editorconfig', lines('[*.cs]', 'csharp_new_line_before_open_brace = types,events'))];
        expect(settingChange(BRACE_FLAGS, odd, 'csharp_new_line_before_open_brace#lambdas', { value: 'true' })?.value).toBe('types,lambdas,events');
    });
});

const DEFAULTS: CatalogNamingDefault[] = [
    {
        symbols: text('Interface'), applicableKinds: 'interface', applicableAccessibilities: 'public, internal, private, protected, protected_internal, private_protected', requiredModifiers: '',
        style: text('Begins with I'), capitalization: 'pascal_case', requiredPrefix: 'I', requiredSuffix: '', wordSeparator: '', severity: 'suggestion',
    },
    {
        symbols: text('Types'), applicableKinds: 'class, struct, interface, enum', applicableAccessibilities: 'public, internal, private, protected, protected_internal, private_protected', requiredModifiers: '',
        style: text('Pascal Case'), capitalization: 'pascal_case', requiredPrefix: '', requiredSuffix: '', wordSeparator: '', severity: 'suggestion',
    },
];

describe('naming', () => {
    const NAMING = lines(
        '[*.{cs,vb}]',
        'dotnet_naming_rule.private_fields.severity = warning',
        'dotnet_naming_rule.private_fields.symbols = private_fields',
        'dotnet_naming_rule.private_fields.style = underscore',
        'dotnet_naming_symbols.private_fields.applicable_kinds = field',
        'dotnet_naming_style.underscore.required_prefix = _',
        'dotnet_naming_style.underscore.capitalization = camel_case',
        'dotnet_naming_style.pascal.capitalization = pascal_case',
        '',
    );

    test('the rules of the file with their symbols, style and severity; every style it defines', () => {
        const { rows, styles } = namingRows([layer('.editorconfig', NAMING)], DEFAULTS);
        expect(rows).toEqual([{ rule: 'private_fields', symbols: 'private_fields', style: 'underscore', severity: 'warning', location: '.editorconfig' }]);
        expect(styles).toEqual(['underscore', 'pascal']);
    });

    test('without rules: Visual Studio\'s own, named as its generator names them', () => {
        const { rows, styles } = namingRows([layer('.editorconfig', '')], DEFAULTS);
        expect(rows).toEqual([
            { rule: 'interface_should_be_begins_with_i', symbols: 'interface', style: 'begins_with_i', severity: 'suggestion', location: '' },
            { rule: 'types_should_be_pascal_case', symbols: 'types', style: 'pascal_case', severity: 'suggestion', location: '' },
        ]);
        expect(styles).toEqual(['begins_with_i', 'pascal_case']);
    });

    test('a change writes the rule\'s entry', () => {
        const edits = namingChangeEdits(NAMING, [layer('.editorconfig', NAMING)], DEFAULTS, 'private_fields', 'style', 'pascal');
        expect(applyEdits(NAMING, edits)).toBe(NAMING.replace('private_fields.style = underscore', 'private_fields.style = pascal'));
    });

    test('a change without rules in any file writes Visual Studio\'s rules first, then the change', () => {
        const before = lines('root = true', '', '[*.cs]', 'indent_size = 4', '');
        const after = applyEdits(before, namingChangeEdits(before, [layer('.editorconfig', before)], DEFAULTS, 'types_should_be_pascal_case', 'severity', 'warning'));
        expect(after).toBe(lines(
            'root = true', '', '[*.cs]', 'indent_size = 4',
            '', '#### Naming styles ####', '', '# Naming rules',
            '', 'dotnet_naming_rule.interface_should_be_begins_with_i.severity = suggestion', 'dotnet_naming_rule.interface_should_be_begins_with_i.symbols = interface', 'dotnet_naming_rule.interface_should_be_begins_with_i.style = begins_with_i',
            '', 'dotnet_naming_rule.types_should_be_pascal_case.severity = warning', 'dotnet_naming_rule.types_should_be_pascal_case.symbols = types', 'dotnet_naming_rule.types_should_be_pascal_case.style = pascal_case',
            '', '# Symbol specifications',
            '', 'dotnet_naming_symbols.interface.applicable_kinds = interface', 'dotnet_naming_symbols.interface.applicable_accessibilities = public, internal, private, protected, protected_internal, private_protected', 'dotnet_naming_symbols.interface.required_modifiers = ',
            '', 'dotnet_naming_symbols.types.applicable_kinds = class, struct, interface, enum', 'dotnet_naming_symbols.types.applicable_accessibilities = public, internal, private, protected, protected_internal, private_protected', 'dotnet_naming_symbols.types.required_modifiers = ',
            '', '# Naming styles',
            '', 'dotnet_naming_style.begins_with_i.required_prefix = I', 'dotnet_naming_style.begins_with_i.required_suffix = ', 'dotnet_naming_style.begins_with_i.word_separator = ', 'dotnet_naming_style.begins_with_i.capitalization = pascal_case',
            '', 'dotnet_naming_style.pascal_case.required_prefix = ', 'dotnet_naming_style.pascal_case.required_suffix = ', 'dotnet_naming_style.pascal_case.word_separator = ', 'dotnet_naming_style.pascal_case.capitalization = pascal_case',
            '',
        ));
    });
});

describe('analyzers', () => {
    const CONFIG = lines('# NOTE: header', '', 'is_global = true', '', '# CA1000: Do not declare static members on generic types', 'dotnet_diagnostic.CA1000.severity = warning', '',
        '# CA2000: Dispose objects before losing scope', 'dotnet_diagnostic.CA2000.severity = warning', '');

    test('the SDK\'s rule list: ID and title from the comment above each rule', () => {
        expect(parseGlobalConfigRules(CONFIG, 'Design')).toEqual([
            { id: 'CA1000', title: 'Do not declare static members on generic types', category: 'Design' },
            { id: 'CA2000', title: 'Dispose objects before losing scope', category: 'Design' },
        ]);
    });

    test('rows sorted by ID, the severity the files set (any case), undefined when not set', () => {
        const rules = [{ id: 'CA2000', title: 'b', category: 'Reliability' }, { id: 'CA1000', title: 'a', category: 'Design' }, { id: 'CA1000', title: 'a', category: 'Design' }];
        const rows = analyzerRows(rules, [layer('.editorconfig', lines('[*.cs]', 'dotnet_diagnostic.ca2000.severity = error'))]);
        expect(rows).toEqual([
            { id: 'CA1000', title: 'a', category: 'Design', severity: undefined, location: '' },
            { id: 'CA2000', title: 'b', category: 'Reliability', severity: 'error', location: '.editorconfig' },
        ]);
    });
});
