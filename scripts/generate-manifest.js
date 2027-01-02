// Regenerates package.json's commands (except the Solution Explorer's context menu commands, see generate-context-menus.js) and their
// English titles in package.nls.json from the features' declarations in src/activation/contributions/*.manifest.ts
// (src/activation/contributions/commandManifest.ts). Run via `npm run generate:manifest`.
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { sortedText } = require('./sort-l10n');

const root = path.join(__dirname, '..');

/** Loads a TypeScript module and the relative modules it imports, transpiled on the fly (the manifest is pure data: no VS Code) */
function loadTs(file, cache = new Map()) {
    if (cache.has(file)) {
        return cache.get(file).exports;
    }
    const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'),
        { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, fileName: file });
    const mod = { exports: {} };
    cache.set(file, mod);
    const requireRelative = id => id.startsWith('.') ? loadTs(path.resolve(path.dirname(file), id) + '.ts', cache) : require(id);
    new Function('module', 'exports', 'require', outputText)(mod, mod.exports, requireRelative);
    return mod.exports;
}

const manifest = loadTs(path.join(root, 'src/activation/contributions/commandManifest.ts'));

const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
fs.writeFileSync(pkgPath, JSON.stringify(manifest.applyCommandContributions(pkg), null, 2) + '\n');

// The titles are NLS keys in package.json: their English text goes here; the translations are written by hand in package.nls.<language>.json (scripts/languages.js)
const nlsPath = path.join(root, 'package.nls.json');
const nls = JSON.parse(fs.readFileSync(nlsPath, 'utf8'));
fs.writeFileSync(nlsPath, sortedText({ ...nls, ...manifest.buildCommandNls() }));
console.log('package.json commands and package.nls.json updated');
