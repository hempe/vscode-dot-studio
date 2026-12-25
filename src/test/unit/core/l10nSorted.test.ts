// The translation files stay sorted by key (scripts/sort-l10n.js), so two branches that each add a string seldom
// conflict: a new key lands in its place instead of at the end, where every branch adds its own
import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '../../../..');
const { translationFiles, sortedText } = require(path.join(root, 'scripts/sort-l10n.js')) as {
    translationFiles(): string[];
    sortedText(object: Record<string, string>): string;
};

describe('translation files', () => {
    const files: string[] = translationFiles();

    it('are the l10n bundles and the package.nls files of English and every language of scripts/languages.js', () => {
        const { LANGUAGES } = require(path.join(root, 'scripts/languages.js')) as { LANGUAGES: { code: string }[] };
        const expected = ['l10n/bundle.l10n.json', 'package.nls.json', ...LANGUAGES.flatMap(({ code }) => [`l10n/bundle.l10n.${code}.json`, `package.nls.${code}.json`])];
        expect(files).toEqual(expect.arrayContaining(expected.map(f => path.normalize(f))));
    });

    it.each(translationFiles())('%s is sorted by key (npm run sort:l10n), without duplicate keys', file => {
        const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
        // A duplicate key disappears in JSON.parse, so the sorted text differs from the file's
        expect(text).toBe(sortedText(JSON.parse(text)));
    });
});
