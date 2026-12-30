import catalogJson from '../../../../services/editorconfig/editorConfigCatalog.json';
import type { CatalogSetting, CatalogText, EditorConfigCatalog } from '../../../../services/editorconfig/editorConfigSettings';

const catalog = catalogJson as unknown as EditorConfigCatalog;
const LANGUAGES = ['en', 'zh-cn', 'de', 'es', 'pt-br'] as const;
const complete = (text: CatalogText) => LANGUAGES.every(language => typeof text[language] === 'string' && text[language].length > 0);
const id = (setting: CatalogSetting) => setting.kind === 'flag' ? `${setting.key}#${setting.flag}` : setting.key;

describe('the EditorConfig designer\'s option catalog (Visual Studio\'s settings, from Roslyn)', () => {
    const all = [...catalog.whitespace, ...catalog.codeStyle];

    test('says where it comes from and has both tabs\' options', () => {
        expect(catalog.source).toMatch(/roslyn/i);
        expect(catalog.whitespace.length).toBeGreaterThan(40);
        expect(catalog.codeStyle.length).toBeGreaterThan(70);
    });

    test('every option has its key, language, kind and default, and every text in the five languages', () => {
        for (const setting of all) {
            expect(setting.key, id(setting)).toMatch(/^[a-z0-9_]+$/);
            expect(['csharp', 'dotnet', 'any'], id(setting)).toContain(setting.language);
            expect(['bool', 'enum', 'flag', 'number'], id(setting)).toContain(setting.kind);
            expect(typeof setting.default, id(setting)).toBe('string');
            expect(complete(setting.group) && complete(setting.description), id(setting)).toBe(true);
            for (const value of setting.values ?? []) {
                expect(complete(value.label), `${id(setting)} ${value.value}`).toBe(true);
            }
        }
    });

    test('no option twice (a list option once per item)', () => {
        const ids = all.map(id);
        expect(ids.filter((item, index) => ids.indexOf(item) !== index)).toEqual([]);
    });

    test('a list of values has the default among them; code-style options have values and a default severity', () => {
        for (const setting of all.filter(item => item.kind === 'enum' || item.kind === 'number')) {
            expect(setting.values?.map(value => value.value), setting.key).toContain(setting.default);
        }
        for (const setting of catalog.codeStyle) {
            expect(setting.values?.length, setting.key).toBeGreaterThan(1);
            expect(['silent', 'suggestion', 'warning', 'error'], setting.key).toContain(setting.defaultSeverity);
        }
    });

    test('Visual Studio\'s three naming rules', () => {
        expect(catalog.namingDefaults.map(rule => rule.symbols.en)).toEqual(['Interface', 'Types', 'Non-Field Members']);
    });
});
