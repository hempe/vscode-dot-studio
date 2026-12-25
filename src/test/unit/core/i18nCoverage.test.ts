import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '../../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const json = (file: string): Record<string, string> => JSON.parse(read(file)) as Record<string, string>;
const { LANGUAGES } = require(path.join(root, 'scripts/languages.js')) as { LANGUAGES: { code: string; name: string; languagePack: string; tour?: string; sameAsEnglish?: string[] }[] };
const codes = LANGUAGES.map(language => language.code);

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
        const relative = path.join(dir, entry.name);
        if (entry.isDirectory()) { return entry.name === '__fixtures__' ? [] : sourceFiles(relative); }
        return /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [relative] : [];
    });
}

/** The first argument of every `t('...')` call that is a plain string, also the two of `t(cond ? 'a' : 'b')` */
function keysOf(files: string[]): { key: string; raw: string; file: string }[] {
    const literal = String.raw`'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"`;
    const call = new RegExp(String.raw`(?<![\w.])t\(\s*(?:[^'"` + '`' + String.raw`()]*\?\s*)?(?:${literal})(?:\s*:\s*'((?:[^'\\\n]|\\.)*)')?`, 'g');
    const found: { key: string; raw: string; file: string }[] = [];
    for (const file of files) {
        for (const match of read(file).matchAll(call)) {
            for (const text of [match[1], match[2], match[3]]) {
                if (text !== undefined) { found.push({ key: text.replace(/\\(.)/g, (_escape, char: string) => char === 'n' ? '\n' : char), raw: text, file }); }
            }
        }
    }
    return found;
}

describe('the list of languages (scripts/languages.js)', () => {
    test('names every language that has translation files, and each has both files', () => {
        const onDisk = (dir: string, pattern: RegExp) => fs.readdirSync(path.join(root, dir)).flatMap(name => pattern.exec(name)?.[1] ?? []);
        expect(onDisk('.', /^package\.nls\.(.+)\.json$/).sort()).toEqual([...codes].sort());
        expect(onDisk('l10n', /^bundle\.l10n\.(.+)\.json$/).sort()).toEqual([...codes].sort());
    });

    test('each language has its tour in the chain (a side tour made by languageTour(code)), in a lane', () => {
        const side = path.join('src', 'test', 'e2e', 'chain', 'side');
        const tours = fs.readdirSync(path.join(root, side)).flatMap(name => /languageTour\('([^']+)'\)/.exec(read(path.join(side, name)))?.[1] ?? []);
        expect(tours.sort()).toEqual([...codes].sort());
        const lanes = read('src/test/e2e/chain/lanes.json');
        expect(LANGUAGES.filter(language => !/^S-[a-z-]+$/.test(language.tour ?? '') || !lanes.includes(`${language.tour}`)).map(language => language.code)).toEqual([]);
    });
});

/** The placeholders of a text, each once ({0} may stand twice in one language and once in another) */
const placeholders = (text: string) => [...new Set(text.match(/\{\d+\}/g) ?? [])].sort();
/** How a text ends: VS's "..." of a command that asks for more, a typographic "…", or neither */
const ellipsis = (text: string) => text.trimEnd().endsWith('...') ? '...' : text.trimEnd().endsWith('…') ? '…' : '';

describe.each(LANGUAGES.map(language => [language.name, language.code]))('translations (%s, %s)', (_name, code) => {
    test('every %key% of package.json is in package.nls.json and the language\'s package.nls file', () => {
        const keys = new Set([...read('package.json').matchAll(/%([\w.-]+)%/g)].map(match => match[1]));
        for (const file of ['package.nls.json', `package.nls.${code}.json`]) {
            const nls = json(file);
            expect([...keys].filter(key => !(key in nls))).toEqual([]);
        }
    });

    test('every t() message of the extension host is in the English and the language\'s l10n bundle', () => {
        const files = sourceFiles('src').filter(file => !file.startsWith(path.join('src', 'webview', 'solution-view')) && read(file).includes("core/i18n'"));
        const keys = keysOf(files);
        for (const file of ['l10n/bundle.l10n.json', `l10n/bundle.l10n.${code}.json`]) {
            const bundle = json(file);
            expect(keys.filter(({ key }) => !(key in bundle)).map(({ key, file: from }) => `${from}: ${key}`)).toEqual([]);
        }
    });

    test('every t() message of the webviews is in the English and the language\'s l10n bundle (the extension hands its bundle to the page)', () => {
        const files = sourceFiles(path.join('src', 'webview')).filter(file => read(file).includes("shared/i18n'") && !file.endsWith(path.join('shared', 'i18n.ts')));
        const keys = keysOf(files);
        expect(keys.length).toBeGreaterThan(100);
        for (const file of ['l10n/bundle.l10n.json', `l10n/bundle.l10n.${code}.json`]) {
            const bundle = json(file);
            expect(keys.filter(({ key }) => !(key in bundle)).map(({ key, file: from }) => `${from}: ${key}`)).toEqual([]);
        }
    });

    test.each([['package.nls.json', `package.nls.${code}.json`], ['l10n/bundle.l10n.json', `l10n/bundle.l10n.${code}.json`]])(
        '%s and %s have the same keys, the same placeholders and the same ellipses', (englishFile, translatedFile) => {
            const english = json(englishFile);
            const translated = json(translatedFile);
            expect(Object.keys(english).filter(key => !(key in translated))).toEqual([]);
            expect(Object.keys(translated).filter(key => !(key in english))).toEqual([]);
            const differ = (what: (text: string) => unknown) => Object.keys(english)
                .filter(key => key in translated && JSON.stringify(what(english[key])) !== JSON.stringify(what(translated[key])))
                .map(key => `${key}: ${translated[key]}`);
            expect(differ(placeholders)).toEqual([]);
            expect(differ(ellipsis)).toEqual([]);
            // A translation is not empty where the English text is not
            expect(Object.keys(english).filter(key => english[key].trim() && !translated[key]?.trim())).toEqual([]);
        });
});
