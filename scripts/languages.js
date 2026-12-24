// The languages the extension speaks besides English (the source): one list for the tests that check the translation files
// (src/test/unit/core/i18nCoverage.test.ts and others) and the language check in the real VS Code (src/test/e2e/check-language.mjs,
// PW_LANG=<code>). Each language has package.nls.<code>.json (the manifest) and l10n/bundle.l10n.<code>.json (extension host and
// webviews); `code` is VS Code's language code (`vscode.env.language`, `--locale`), `languagePack` the ID of VS Code's language pack
// for it (Marketplace and Open VSX).
const LANGUAGES = [
    { code: 'de', name: 'German', languagePack: 'MS-CEINTL.vscode-language-pack-de' },
    { code: 'zh-cn', name: 'Simplified Chinese', languagePack: 'MS-CEINTL.vscode-language-pack-zh-hans' },
    { code: 'pt-br', name: 'Brazilian Portuguese', languagePack: 'MS-CEINTL.vscode-language-pack-pt-BR' },
];

/** The language of a code, or an error naming the known ones */
function language(code) {
    const found = LANGUAGES.find(entry => entry.code === code);
    if (!found) {
        throw new Error(`unknown language "${code}"; scripts/languages.js knows ${LANGUAGES.map(entry => entry.code).join(', ')}`);
    }
    return found;
}

module.exports = { LANGUAGES, language };
