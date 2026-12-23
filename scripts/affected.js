// `npm run affected [base] [-- options]`: the jest test files and Playwright checks a change needs, from features.json.
//
//   npm run affected                      what this branch changed since origin/master, plus uncommitted and new files
//   npm run affected origin/1.6           since the branch left origin/1.6 (git diff base...HEAD)
//   npm run affected -- --files a.ts b.ts these files instead of a diff
//   --fast                                without the tests that run dotnet/MSBuild (*.dotnet.test.ts, *.msbuild.test.ts)
//   --json                                the result as JSON
//
// A changed file selects the tests and checks of every feature whose `files` it is in (a lib of the checks: the feature's
// checks); a changed test file or check selects itself; a hub file (features.json `hubs`) adds the smoke set. Files of no
// feature are listed as unmapped (src/test/unit/build/featureMap.test.ts keeps src/ fully mapped).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { minimatch } = require('minimatch');

const root = path.join(__dirname, '..');

function loadMap() {
    return JSON.parse(fs.readFileSync(path.join(root, 'features.json'), 'utf8'));
}

// A glob that starts with ! takes files out again: a file matches when one of the other globs matches it and no ! glob does
const matches = (file, globs) => {
    const match = glob => minimatch(file, glob, { dot: true });
    const all = globs ?? [];
    return all.some(glob => !glob.startsWith('!') && match(glob)) && !all.some(glob => glob.startsWith('!') && match(glob.slice(1)));
};

/** The files of the repository (tracked and new, not ignored), with forward slashes */
function repoFiles() {
    return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
        .split('\n').filter(Boolean).filter(file => fs.existsSync(path.join(root, file)));
}

/** Jest's test files (jest.config.js: *.test / *.spec .ts/.tsx under src/, not the Playwright checks) */
const isJestTest = file => file.startsWith('src/') && !file.startsWith('src/test/e2e/') && /\.(test|spec)\.tsx?$/.test(file);
const isCheck = file => /^src\/test\/e2e\/check-[^/]+\.mjs$/.test(file);
const isDotnetTest = file => /\.(dotnet|msbuild)\.test\.tsx?$/.test(file);

/** The jest files and checks of one feature: its `jest` globs, the tests among its `files` (co-located specs), its `checks` */
function featureTests(feature, files) {
    return {
        jest: files.filter(file => isJestTest(file) && (matches(file, feature.jest) || matches(file, feature.files))),
        checks: files.filter(file => isCheck(file) && matches(file, feature.checks)),
    };
}

/**
 * What `changed` needs. `files`: the repository's files (to expand the globs).
 * @returns {{ features: string[], jest: string[], checks: string[], smoke: boolean, unmapped: string[] }}
 */
function select(changed, map, files, { fast = false } = {}) {
    const jest = new Set();
    const checks = new Set();
    const features = new Set();
    const unmapped = [];
    let smoke = false;
    for (const file of changed) {
        let mapped = false;
        if (isJestTest(file) && fs.existsSync(path.join(root, file))) {
            jest.add(file);
            mapped = true;
        } else if (isCheck(file) && fs.existsSync(path.join(root, file))) {
            checks.add(file);
            mapped = true;
        } else {
            for (const [name, feature] of Object.entries(map.features)) {
                const own = matches(file, feature.files);
                const checkLib = !own && matches(file, feature.checks);
                const testHelper = !own && !checkLib && matches(file, feature.jest);
                if (!own && !checkLib && !testHelper) continue;
                mapped = true;
                features.add(name);
                const tests = featureTests(feature, files);
                if (own || testHelper) tests.jest.forEach(test => jest.add(test));
                if (own || checkLib) tests.checks.forEach(check => checks.add(check));
            }
        }
        if (matches(file, map.hubs.files)) {
            smoke = true;
            mapped = true;
        }
        if (!mapped) unmapped.push(file);
    }
    // The assertion inventory (src/test/e2e/chain/assertions.json) goes stale when a check's labels or the chain's steps change
    const assertionCoverage = 'src/test/unit/build/e2eAssertionCoverage.test.ts';
    if (changed.some(file => /^src\/test\/e2e\/(check-[^/]+|lib[^/]*|[^/]+-lib)\.mjs$/.test(file) || file.startsWith('src/test/e2e/chain/'))
        && files.includes(assertionCoverage)) {
        jest.add(assertionCoverage);
    }
    if (smoke) {
        files.filter(file => isJestTest(file) && matches(file, map.hubs.smoke.jest)).forEach(test => jest.add(test));
        files.filter(file => isCheck(file) && matches(file, map.hubs.smoke.checks)).forEach(check => checks.add(check));
    }
    return {
        features: [...features].sort(),
        jest: [...jest].filter(file => !fast || !isDotnetTest(file)).sort(),
        checks: [...checks].sort(),
        smoke,
        unmapped: unmapped.sort(),
    };
}

/** The files changed since `base` (git diff base...HEAD), plus uncommitted changes and new files */
function changedFiles(base) {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
    return [...new Set([
        ...git('diff', '--name-only', `${base}...HEAD`),
        ...git('diff', '--name-only', 'HEAD'),
        ...git('ls-files', '--others', '--exclude-standard'),
    ])].sort();
}

module.exports = { loadMap, repoFiles, select, featureTests, isJestTest, isCheck, matches };

if (require.main === module) {
    const args = process.argv.slice(2);
    const json = args.includes('--json');
    const fast = args.includes('--fast');
    const filesAt = args.indexOf('--files');
    const positional = (filesAt >= 0 ? args.slice(0, filesAt) : args).filter(arg => !arg.startsWith('--'));
    const base = positional[0] ?? 'origin/master';
    const changed = filesAt >= 0 ? args.slice(filesAt + 1).filter(arg => !arg.startsWith('--')).map(file => file.split(path.sep).join('/')) : changedFiles(base);
    const result = select(changed, loadMap(), repoFiles(), { fast });
    result.header = `${changed.length} changed file(s)${filesAt >= 0 ? '' : ` since ${base}`}`;
    result.fast = fast;
    if (json) {
        console.log(JSON.stringify({ base: filesAt >= 0 ? undefined : base, changed, ...result }, null, 2));
    } else {
        print(result);
    }
}

function print(result) {
    const fast = result.fast;
    console.log(`${result.header}; features: ${result.features.join(', ') || '-'}${result.smoke ? '; hub files changed: smoke set added' : ''}`);
    if (result.unmapped.length) console.log(`\nIn no feature (features.json): ${result.unmapped.join(' ')}`);
    console.log(`\nJest (${result.jest.length}${fast ? ', without dotnet/MSBuild tests' : ''}):`);
    result.jest.forEach(file => console.log(`  ${file}`));
    console.log(`\nPlaywright checks (${result.checks.length}):`);
    result.checks.forEach(file => console.log(`  ${path.basename(file)}`));
    if (result.jest.length) console.log(`\nnpx jest --maxWorkers=4 ${result.jest.join(' ')}`);
    if (result.checks.length) console.log(`cd src/test/e2e && for c in ${result.checks.map(file => path.basename(file)).join(' ')}; do ./run.sh "$c"; done`);
}
