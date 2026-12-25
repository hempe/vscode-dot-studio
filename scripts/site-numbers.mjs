#!/usr/bin/env node
// Counts the numbers the website (site/index.html) states about the tests and the languages, from the repository itself, and
// writes them into the page between markers: <!--n:KEY-->value<!--/n-->. Re-run on release day, before the release pull request
// (RELEASING.md); `--check` exits 1 when the page's numbers are not the repository's, `--print` prints them as JSON and changes nothing.
//
// What is counted, and how (no estimates, no CI logs):
// - unitTests / unitTestFiles: the `it(...)` and `test(...)` declarations (also `.each`, `.concurrent`, `.failing`; not `.skip` or
//   `.todo`) in the files Jest runs (jest.config.js: *.test.ts(x), *.spec.ts(x) and files under __tests__, below src/, without src/test/e2e).
//   A declaration is counted once: an `it.each` table and a test declared in a loop run more often than that, so Jest runs more tests than this.
// - csharpTests: the [Fact] and [Theory] methods of the refactorings' C# tests (server-extension/*Tests*), a theory counted once.
// - checks: the Playwright checks, src/test/e2e/check-*.mjs, each a run of the real VS Code; macosChecks: those listed in
//   src/test/e2e/macos-checks.txt, the set that runs on macOS.
// - checkAssertions: the assertions of those checks and the helpers they share, from the assertion inventory
//   (src/test/e2e/chain/assertions.json, `npm run generate:assertions`; e2eAssertionCoverage.test.ts fails when it is stale), entries of deleted checks left out.
// - chainChapters / chainSteps / chainAssertions: the chain (src/test/e2e/chain): its chapters (main and side tours), their steps and the
//   assertions the steps declare (`expect`; the runner's own per-step ones, run/pose/capture, not counted). Without CHAIN_SELFTEST.
// - languages: English and every language with both its manifest (package.nls.<lang>.json) and its texts (l10n/bundle.l10n.<lang>.json).
// - version / countedOn: the CHANGELOG's newest version heading and today's date (SITE_NUMBERS_DATE=YYYY-MM-DD to set it).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = join(root, 'site', 'index.html');

/** Every file below `dir` (relative to the repository, with /), without node_modules, bin, obj and dot folders */
function files(dir) {
    const out = [];
    const walk = d => {
        for (const name of readdirSync(d)) {
            if (name === 'node_modules' || name === 'bin' || name === 'obj' || name.startsWith('.')) continue;
            const full = join(d, name);
            if (statSync(full).isDirectory()) walk(full);
            else out.push(relative(root, full).split(sep).join('/'));
        }
    };
    if (existsSync(dir)) walk(dir);
    return out.sort();
}

const TEST_DECLARATION = /^\s*(?:it|test)(?:\.(?:each|concurrent|failing|only))*\s*[(`]/;

function unitTests() {
    const testFiles = files(join(root, 'src'))
        .filter(f => !f.startsWith('src/test/e2e/'))
        .filter(f => /\.(spec|test)\.tsx?$/.test(f) || (/(^|\/)__tests__\//.test(f) && /\.tsx?$/.test(f)));
    let tests = 0;
    let withTests = 0;
    for (const f of testFiles) {
        const n = readFileSync(join(root, f), 'utf8').split('\n').filter(line => TEST_DECLARATION.test(line)).length;
        tests += n;
        if (n) withTests++;
    }
    return { unitTests: tests, unitTestFiles: withTests };
}

function csharpTests() {
    let n = 0;
    for (const f of files(join(root, 'server-extension')).filter(f => /Tests?\//.test(f) && f.endsWith('.cs'))) {
        n += (readFileSync(join(root, f), 'utf8').match(/^\s*\[(?:Fact|Theory)\b/gm) ?? []).length;
    }
    return { csharpTests: n };
}

function checks() {
    const e2e = join(root, 'src', 'test', 'e2e');
    const checkFiles = readdirSync(e2e).filter(n => /^check-.+\.mjs$/.test(n));
    const inventory = JSON.parse(readFileSync(join(e2e, 'chain', 'assertions.json'), 'utf8'));
    const checkAssertions = Object.values(inventory.checks)
        .filter(entry => existsSync(join(root, entry.file)))
        .reduce((sum, entry) => sum + entry.ids.length, 0);
    const macosChecks = readFileSync(join(e2e, 'macos-checks.txt'), 'utf8').split('\n').filter(l => /^check-.+\.mjs\s*$/.test(l.trim())).length;
    return { checks: checkFiles.length, checkAssertions, macosChecks };
}

async function chain() {
    delete process.env.CHAIN_SELFTEST;
    const chainDir = join(root, 'src', 'test', 'e2e', 'chain');
    const { loadScenario } = await import(pathToFileURL(join(chainDir, 'runner', 'scenario.mjs')).href);
    const chapters = await loadScenario(chainDir);
    const steps = chapters.flatMap(c => c.steps);
    return {
        chainChapters: chapters.length,
        chainSteps: steps.length,
        chainAssertions: steps.reduce((sum, s) => sum + (s.expect?.length ?? 0), 0),
    };
}

const LANGUAGE_NAMES = { 'zh-cn': 'Simplified Chinese', 'zh-tw': 'Traditional Chinese', de: 'German', es: 'Spanish', 'pt-br': 'Brazilian Portuguese', fr: 'French', it: 'Italian', ja: 'Japanese', ko: 'Korean', ru: 'Russian' };

function languages() {
    const codes = readdirSync(join(root, 'l10n'))
        .map(n => /^bundle\.l10n\.(.+)\.json$/.exec(n)?.[1])
        .filter(code => code && existsSync(join(root, `package.nls.${code}.json`)))
        .sort();
    const names = ['English', ...codes.map(c => LANGUAGE_NAMES[c] ?? c)];
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    return { languages: list, languageCount: names.length };
}

function version() {
    const heading = /^## (\d+\.\d+\.\d+)/m.exec(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'));
    const date = process.env.SITE_NUMBERS_DATE ?? new Date().toISOString().slice(0, 10);
    return { version: heading?.[1] ?? '?', countedOn: date };
}

const format = value => (typeof value === 'number' ? value.toLocaleString('en-US') : String(value));

const numbers = { ...unitTests(), ...csharpTests(), ...checks(), ...(await chain()), ...languages(), ...version() };

if (process.argv.includes('--print')) {
    process.stdout.write(`${JSON.stringify(numbers, null, 2)}\n`);
    process.exit(0);
}

const html = readFileSync(page, 'utf8');
// --check compares the counts, not the day they were taken
if (process.argv.includes('--check')) numbers.countedOn = /<!--n:countedOn-->([\s\S]*?)<!--\/n-->/.exec(html)?.[1] ?? numbers.countedOn;
const unknown = new Set();
const marker = /<!--n:([A-Za-z]+)-->[\s\S]*?<!--\/n-->/g;
const updated = html.replace(marker, (whole, key) => {
    if (!(key in numbers)) { unknown.add(key); return whole; }
    return `<!--n:${key}-->${format(numbers[key])}<!--/n-->`;
});
if (unknown.size) {
    process.stderr.write(`site-numbers: unknown markers in site/index.html: ${[...unknown].join(', ')}\n`);
    process.exit(2);
}
if (process.argv.includes('--check')) {
    if (updated !== html) {
        process.stderr.write('site-numbers: site/index.html has other numbers than the repository; run node scripts/site-numbers.mjs\n');
        process.exit(1);
    }
    process.exit(0);
}
if (updated !== html) writeFileSync(page, updated);
for (const [key, value] of Object.entries(numbers)) process.stdout.write(`${key}: ${format(value)}\n`);
