/**
 * The EditorConfig designer's model: the option catalog (`editorConfigCatalog.json`, Visual Studio's settings and texts taken from
 * Roslyn) and the `.editorconfig` files that apply (the opened one and its parents up to `root = true`) turned into the rows of the
 * Whitespace, Code Style, Naming Style and Analyzers tabs, and a change in a row turned into the entry to write. Pure: no `vscode`,
 * no Node modules.
 */
import {
    addEntriesEdits, applyEdits, effectiveEntries, normalizeSeverity, parseEditorConfig, setOptionEdits, splitSeverity,
    type EditorConfigFile, type EditorConfigTextEdit, type OptionLanguage, type Severity,
} from './editorConfigDocument';
import type { EditorConfigAnalyzerRow, EditorConfigNamingRow, EditorConfigSettingRow } from '../../types/editorConfig';

export type CatalogLanguage = 'en' | 'zh-cn' | 'de' | 'es' | 'pt-br';
export type CatalogText = Record<CatalogLanguage, string>;

export interface CatalogSetting {
    key: string;
    language: OptionLanguage;
    group: CatalogText;
    description: CatalogText;
    kind: 'bool' | 'enum' | 'flag' | 'number';
    flag?: string;
    values?: Array<{ value: string; label: CatalogText }>;
    trueValue?: string;
    falseValue?: string;
    default: string;
    defaultSeverity?: Severity;
    rules?: string[];
    docs?: string;
}

export interface CatalogNamingDefault {
    symbols: CatalogText;
    applicableKinds: string;
    applicableAccessibilities: string;
    requiredModifiers: string;
    style: CatalogText;
    capitalization: string;
    requiredPrefix: string;
    requiredSuffix: string;
    wordSeparator: string;
    severity: Severity;
}

export interface EditorConfigCatalog {
    source: string;
    whitespace: CatalogSetting[];
    codeStyle: CatalogSetting[];
    namingDefaults: CatalogNamingDefault[];
}

/** One .editorconfig that applies: `label` is what the Location column shows */
export interface EditorConfigLayer {
    label: string;
    file: EditorConfigFile;
}

/** The catalog's language for VS Code's (`zh-cn`, `de`, `pt-br`, ...); English for the others */
export function catalogLanguage(language: string): CatalogLanguage {
    const lower = language.toLowerCase();
    if (lower === 'zh-cn' || lower === 'zh-hans') {
        return 'zh-cn';
    }
    if (lower === 'pt-br') {
        return 'pt-br';
    }
    const base = lower.split('-')[0];
    return base === 'de' || base === 'es' ? base : 'en';
}

export function textIn(text: CatalogText, language: CatalogLanguage): string {
    return text[language] || text.en;
}

/** The value of each key a C# file of the folder gets, and the file it comes from (the nearest file wins) */
export function effectiveValues(layers: readonly EditorConfigLayer[]): Map<string, { value: string; location: string }> {
    const result = new Map<string, { value: string; location: string }>();
    for (const layer of layers) {
        for (const [key, entry] of effectiveEntries(layer.file)) {
            result.set(key, { value: entry.value, location: layer.label });
        }
    }
    return result;
}

const settingId = (setting: CatalogSetting) => setting.kind === 'flag' ? `${setting.key}#${setting.flag}` : setting.key;

/** The items of a list option (csharp_new_line_before_open_brace = types,methods): `all` is every item the catalog knows */
function flagItems(value: string, all: readonly string[]): string[] {
    const lower = value.trim().toLowerCase();
    if (lower === 'all') {
        return [...all];
    }
    if (lower === 'none' || lower === 'false' || lower === '') {
        return [];
    }
    return lower.split(',').map(item => item.trim()).filter(Boolean);
}

/** The catalog's items of a list option, each flag's own words (a flag may stand for two: `methods,local_functions`) */
function flagsOf(catalog: readonly CatalogSetting[], key: string): CatalogSetting[] {
    return catalog.filter(setting => setting.key === key && setting.kind === 'flag');
}

function flagWords(setting: CatalogSetting): string[] {
    return (setting.flag ?? '').split(',').map(word => word.trim().toLowerCase()).filter(Boolean);
}

function currentFlags(catalog: readonly CatalogSetting[], key: string, values: Map<string, { value: string }>): string[] {
    const flags = flagsOf(catalog, key);
    const set = values.get(key.toLowerCase());
    return set
        ? flagItems(set.value, flags.flatMap(flagWords))
        : flags.filter(flag => flag.default === 'true').flatMap(flagWords);
}

/** The rows of one tab; `defaults` replaces the catalog's default of a key (end_of_line: the system's line end, as Visual Studio's) */
export function settingRows(
    catalog: readonly CatalogSetting[], layers: readonly EditorConfigLayer[], language: CatalogLanguage, checkboxes: boolean, defaults: Readonly<Record<string, string>> = {},
): EditorConfigSettingRow[] {
    const values = effectiveValues(layers);
    return catalog.map(setting => {
        const set = values.get(setting.key.toLowerCase());
        const { value: rawValue, severity } = set ? splitSeverity(set.value) : { value: defaults[setting.key] ?? setting.default, severity: undefined };
        const row: EditorConfigSettingRow = {
            id: settingId(setting),
            key: setting.key,
            group: textIn(setting.group, language),
            description: textIn(setting.description, language),
            control: 'list',
            options: [],
            value: rawValue,
            location: set?.location ?? '',
            docs: setting.docs,
        };
        if (setting.defaultSeverity) {
            row.severity = severity ?? setting.defaultSeverity;
        }
        if (setting.kind === 'flag') {
            row.control = 'checkbox';
            row.value = String(flagWords(setting).every(word => currentFlags(catalog, setting.key, values).includes(word)));
        } else if (setting.kind === 'bool' && checkboxes && !setting.values?.length) {
            row.control = 'checkbox';
            row.value = String(rawValue.toLowerCase() === (setting.trueValue ?? 'true'));
        } else {
            row.options = (setting.values ?? (setting.kind === 'bool' ? [{ value: 'true', label: YES }, { value: 'false', label: NO }] : []))
                .map(option => ({ value: option.value, label: textIn(option.label, language) }));
            const known = row.options.find(option => option.value.toLowerCase() === rawValue.toLowerCase());
            if (known) {
                row.value = known.value;
            } else if (rawValue) {
                // A value the catalog does not list (a newer option value, a typo): shown as it is written
                row.options.push({ value: rawValue, label: rawValue });
            }
        }
        return row;
    });
}

const YES: CatalogText = { en: 'Yes', 'zh-cn': '是', de: 'Ja', es: 'Sí', 'pt-br': 'Sim' };
const NO: CatalogText = { en: 'No', 'zh-cn': '否', de: 'Nein', es: 'No', 'pt-br': 'Não' };

/** A change in a row as the entry to write (`key = value`), or undefined for an unknown row */
export function settingChange(
    catalog: readonly CatalogSetting[], layers: readonly EditorConfigLayer[], id: string, change: { value: string } | { severity: Severity },
): { key: string; value: string; language: OptionLanguage } | undefined {
    const setting = catalog.find(candidate => settingId(candidate) === id);
    if (!setting) {
        return undefined;
    }
    const values = effectiveValues(layers);
    const set = values.get(setting.key.toLowerCase());
    if (setting.kind === 'flag') {
        if (!('value' in change)) {
            return undefined;
        }
        const flags = flagsOf(catalog, setting.key);
        const all = flags.flatMap(flagWords);
        const on = change.value === 'true';
        const current = currentFlags(catalog, setting.key, values).filter(word => on || !flagWords(setting).includes(word));
        const words = on ? [...current, ...flagWords(setting).filter(word => !current.includes(word))] : current;
        // In the catalog's order, words it does not know (written by hand) after them
        const ordered = [...all.filter(word => words.includes(word)), ...words.filter(word => !all.includes(word))];
        const isBraces = setting.key === 'csharp_new_line_before_open_brace';
        let value = ordered.join(',');
        if (isBraces && all.every(word => ordered.includes(word)) && ordered.length === all.length) {
            value = 'all';
        } else if (!ordered.length) {
            value = isBraces ? 'none' : 'false';
        }
        return { key: setting.key, value, language: setting.language };
    }
    const { value: currentValue, severity: currentSeverity } = set ? splitSeverity(set.value) : { value: setting.default, severity: undefined };
    let value: string;
    if ('value' in change) {
        value = setting.kind === 'bool' && (setting.trueValue || setting.falseValue)
            ? (change.value === 'true' ? setting.trueValue ?? 'true' : setting.falseValue ?? 'false')
            : change.value;
    } else {
        value = currentValue;
    }
    if (setting.defaultSeverity) {
        // Visual Studio writes a code-style option with its severity: `true:suggestion`
        const severity = 'severity' in change ? change.severity : currentSeverity ?? setting.defaultSeverity;
        value = `${value}:${severity}`;
    } else if ('severity' in change) {
        return undefined;
    }
    return { key: setting.key, value, language: setting.language };
}

// ---- Naming Style ----

interface NamingEntries {
    rules: Map<string, { symbols?: string; style?: string; severity?: string; location: string }>;
    styles: string[];
}

function namingEntries(layers: readonly EditorConfigLayer[]): NamingEntries {
    const rules: NamingEntries['rules'] = new Map();
    const styles: string[] = [];
    for (const layer of layers) {
        for (const [key, entry] of effectiveEntries(layer.file)) {
            const rule = /^dotnet_naming_rule\.(.+)\.(symbols|style|severity)$/.exec(key);
            if (rule) {
                const current = rules.get(rule[1]) ?? { location: layer.label };
                current[rule[2] as 'symbols' | 'style' | 'severity'] = entry.value;
                current.location = layer.label;
                rules.set(rule[1], current);
            }
            const style = /^dotnet_naming_style\.(.+)\.(capitalization|required_prefix|required_suffix|word_separator)$/.exec(key);
            if (style && !styles.includes(style[1])) {
                styles.push(style[1]);
            }
        }
    }
    return { rules, styles };
}

/** The naming rules the files have, or Visual Studio's own three when none has any */
export function namingRows(layers: readonly EditorConfigLayer[], defaults: readonly CatalogNamingDefault[]): { rows: EditorConfigNamingRow[]; styles: string[] } {
    const { rules, styles } = namingEntries(layers);
    if (rules.size === 0) {
        const named = defaults.map(namingDefaultNames);
        return {
            rows: named.map(({ rule, symbols, style }, index) => ({ rule, symbols, style, severity: defaults[index].severity, location: '' })),
            styles: [...new Set(named.map(names => names.style))],
        };
    }
    const rows = [...rules].map(([rule, entry]) => ({
        rule,
        symbols: entry.symbols ?? '',
        style: entry.style ?? '',
        severity: normalizeSeverity(entry.severity ?? '') ?? 'suggestion',
        location: entry.location,
    }));
    const used = rows.map(row => row.style).filter(style => style && !styles.includes(style));
    return { rows, styles: [...styles, ...new Set(used)] };
}

/** The names Visual Studio's generator gives a default rule: symbols `interface`, style `begins_with_i`, rule `interface_should_be_begins_with_i` */
function namingDefaultNames(rule: CatalogNamingDefault): { rule: string; symbols: string; style: string } {
    const name = (text: string) => text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const symbols = name(rule.symbols.en);
    const style = name(rule.style.en);
    return { rule: `${symbols}_should_be_${style}`, symbols, style };
}

/** Visual Studio's naming rules as its "Generate .editorconfig file from settings" writes them */
export function namingDefaultsLines(defaults: readonly CatalogNamingDefault[]): string[] {
    const named = defaults.map(rule => ({ rule, names: namingDefaultNames(rule) }));
    const lines = ['', '#### Naming styles ####', '', '# Naming rules'];
    for (const { rule, names } of named) {
        lines.push('', `dotnet_naming_rule.${names.rule}.severity = ${rule.severity}`, `dotnet_naming_rule.${names.rule}.symbols = ${names.symbols}`, `dotnet_naming_rule.${names.rule}.style = ${names.style}`);
    }
    lines.push('', '# Symbol specifications');
    const seenSymbols = new Set<string>();
    for (const { rule, names } of named) {
        if (!seenSymbols.has(names.symbols)) {
            seenSymbols.add(names.symbols);
            lines.push('', `dotnet_naming_symbols.${names.symbols}.applicable_kinds = ${rule.applicableKinds}`,
                `dotnet_naming_symbols.${names.symbols}.applicable_accessibilities = ${rule.applicableAccessibilities}`,
                `dotnet_naming_symbols.${names.symbols}.required_modifiers = ${rule.requiredModifiers}`);
        }
    }
    lines.push('', '# Naming styles');
    const seenStyles = new Set<string>();
    for (const { rule, names } of named) {
        if (!seenStyles.has(names.style)) {
            seenStyles.add(names.style);
            lines.push('', `dotnet_naming_style.${names.style}.required_prefix = ${rule.requiredPrefix}`,
                `dotnet_naming_style.${names.style}.required_suffix = ${rule.requiredSuffix}`,
                `dotnet_naming_style.${names.style}.word_separator = ${rule.wordSeparator}`,
                `dotnet_naming_style.${names.style}.capitalization = ${rule.capitalization}`);
        }
    }
    return lines;
}

/**
 * A change of a naming rule's style or severity. With no naming rules in any file, Visual Studio first writes its own rules into the
 * opened file (naming rules do not layer: the file's rules replace Visual Studio's), then changes the one.
 */
export function namingChangeEdits(
    text: string, layers: readonly EditorConfigLayer[], defaults: readonly CatalogNamingDefault[], rule: string, field: 'style' | 'severity', value: string,
): EditorConfigTextEdit[] {
    let updated = text;
    if (namingEntries(layers).rules.size === 0) {
        updated = applyEdits(updated, addEntriesEdits(updated, parseEditorConfig(updated), namingDefaultsLines(defaults), 'dotnet'));
    }
    updated = applyEdits(updated, setOptionEdits(updated, `dotnet_naming_rule.${rule}.${field}`, value, 'dotnet'));
    return diffEdits(text, updated);
}

/** One edit from `before` to `after` (the changed middle) */
export function diffEdits(before: string, after: string): EditorConfigTextEdit[] {
    if (before === after) {
        return [];
    }
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) {
        start++;
    }
    let end = 0;
    while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) {
        end++;
    }
    return [{ start, end: before.length - end, text: after.slice(start, after.length - end) }];
}

// ---- Analyzers ----

export interface AnalyzerRule {
    id: string;
    title: string;
    category: string;
}

/** The rules of one of the SDK's `analysislevel*.globalconfig` files: `# CA1000: Title` above `dotnet_diagnostic.CA1000.severity = ...` */
export function parseGlobalConfigRules(text: string, category: string): AnalyzerRule[] {
    const rules: AnalyzerRule[] = [];
    const lines = text.split(/\r?\n/);
    for (let i = 1; i < lines.length; i++) {
        const rule = /^\s*dotnet_diagnostic\.([A-Za-z]+\d+)\.severity\s*=/.exec(lines[i]);
        const title = /^\s*#\s*([A-Za-z]+\d+)\s*:\s*(.*)$/.exec(lines[i - 1]);
        if (rule && title && title[1] === rule[1]) {
            rules.push({ id: rule[1], title: title[2].trim(), category });
        }
    }
    return rules;
}

export function analyzerRows(rules: readonly AnalyzerRule[], layers: readonly EditorConfigLayer[]): EditorConfigAnalyzerRow[] {
    const values = effectiveValues(layers);
    const seen = new Set<string>();
    return rules.filter(rule => !seen.has(rule.id) && seen.add(rule.id))
        .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
        .map(rule => {
            const set = values.get(`dotnet_diagnostic.${rule.id.toLowerCase()}.severity`);
            return { ...rule, severity: set ? normalizeSeverity(set.value) ?? undefined : undefined, location: set?.location ?? '' };
        });
}
