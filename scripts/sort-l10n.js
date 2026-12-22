// Sorts the translation files by key, so two branches that each add a string seldom touch the same lines:
// l10n/bundle.l10n*.json and package.nls*.json. `npm run sort:l10n` writes them; `npm run generate:menus` sorts
// package.nls.json itself; src/test/unit/core/l10nSorted.test.ts fails when one is not sorted.
// Usage: node scripts/sort-l10n.js [--check]
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

/** The translation files: the l10n bundles and the manifest's package.nls files */
function translationFiles() {
    const l10n = fs.readdirSync(path.join(root, 'l10n')).filter(name => /^bundle\.l10n(\..+)?\.json$/.test(name)).map(name => path.join('l10n', name));
    const nls = fs.readdirSync(root).filter(name => /^package\.nls(\..+)?\.json$/.test(name));
    return [...l10n, ...nls].sort();
}

/** The object with its keys in code-unit order (the same on every machine, unlike a locale compare) */
function sortKeys(object) {
    return Object.fromEntries(Object.keys(object).sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map(key => [key, object[key]]));
}

/** The text a translation file should have: sorted keys, two spaces, a newline at the end */
function sortedText(object) {
    return JSON.stringify(sortKeys(object), null, 2) + '\n';
}

module.exports = { translationFiles, sortKeys, sortedText };

if (require.main === module) {
    const check = process.argv.includes('--check');
    let unsorted = 0;
    for (const file of translationFiles()) {
        const full = path.join(root, file);
        const text = fs.readFileSync(full, 'utf8');
        const sorted = sortedText(JSON.parse(text));
        if (text === sorted) continue;
        unsorted++;
        if (check) {
            console.log(`${file} is not sorted (npm run sort:l10n)`);
        } else {
            fs.writeFileSync(full, sorted);
            console.log(`${file} sorted`);
        }
    }
    process.exitCode = check && unsorted ? 1 : 0;
}
