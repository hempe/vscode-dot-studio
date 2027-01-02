// The languages the extension speaks besides English (the source): one list for the tests that check the translation files
// (src/test/unit/core/i18nCoverage.test.ts and others) and the language tours in the real VS Code (src/test/e2e/chain/language-tour.mjs,
// one side tour per language). Each language has package.nls.<code>.json (the manifest) and l10n/bundle.l10n.<code>.json (extension host
// and webviews); `code` is VS Code's language code (`vscode.env.language`, `--locale`), `languagePack` the ID of VS Code's language pack
// for it (Marketplace and Open VSX), `tour` the ID of its side tour in the chain (a file side/<name>.mjs: `languageTour(code)`), and
// `sameAsEnglish` the English keys whose text Visual Studio keeps in that language too (German "Build"): the tour accepts them untranslated.
const LANGUAGES = [
    { code: 'de', name: 'German', languagePack: 'MS-CEINTL.vscode-language-pack-de', tour: 'S-german', sameAsEnglish: ['Updates', 'Code', 'Build', 'ID'] },
    { code: 'es', name: 'Spanish', languagePack: 'MS-CEINTL.vscode-language-pack-es', tour: 'S-spanish', sameAsEnglish: ['General'] },
    { code: 'pt-br', name: 'Brazilian Portuguese', languagePack: 'MS-CEINTL.vscode-language-pack-pt-BR', tour: 'S-portuguese', sameAsEnglish: ['Build', 'ID'] },
    { code: 'zh-cn', name: 'Simplified Chinese', languagePack: 'MS-CEINTL.vscode-language-pack-zh-hans', tour: 'S-chinese', sameAsEnglish: [] },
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
