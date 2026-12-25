// `npm run affected [base] [-- options]`: the unit test files (Vitest) and Playwright checks a change needs, from features.json.
//
//   npm run affected                      what this branch changed since origin/master, plus uncommitted and new files
//   npm run affected origin/1.6           since the branch left origin/1.6 (git diff base...HEAD)
//   npm run affected -- --files a.ts b.ts these files instead of a diff
//   --fast                                without the tests that run dotnet/MSBuild (*.dotnet.test.ts, *.msbuild.test.ts)
//   --json                                the result as JSON
//
// A changed file selects the tests and checks of every feature whose `files` it is in (a lib of the checks: the feature's
// checks); a changed test file or check selects itself; a hub file (features.json `hubs`) adds the smoke set. Files of no
// feature are listed as unmapped (src/test/unit/build/featureMap.test.ts keeps src/ fully mapped). A changed helper module of the
// checks (src/test/e2e/lib/*.mjs) selects the checks and helper libraries that import one of its helpers (through lib.mjs or directly).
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

/** The unit test files (vitest.config.mts: *.test / *.spec .ts/.tsx under src/, not the Playwright checks) */
const isUnitTest = file => file.startsWith('src/') && !file.startsWith('src/test/e2e/') && /\.(test|spec)\.tsx?$/.test(file);
const isCheck = file => /^src\/test\/e2e\/check-[^/]+\.mjs$/.test(file);
const isDotnetTest = file => /\.(dotnet|msbuild)\.test\.tsx?$/.test(file);

/** The unit test files and checks of one feature: its `unit` globs, the tests among its `files` (co-located specs), its `checks` */
function featureTests(feature, files) {
    return {
        unit: files.filter(file => isUnitTest(file) && (matches(file, feature.unit) || matches(file, feature.files))),
        checks: files.filter(file => isCheck(file) && matches(file, feature.checks)),
    };
}

/** A module of the checks' helpers (src/test/e2e/lib/, re-exported by lib.mjs) */
const isLibModule = file => /^src\/test\/e2e\/lib\/[^/]+\.mjs$/.test(file);
const LIB = 'src/test/e2e/lib.mjs';
const read = file => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
/** `dir/spec` as a repository path with forward slashes */
const resolveSpec = (from, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));

/** The names a module exports itself (export function / const / class) */
const ownExports = text => [...text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);

/** What a file imports: [{ from (repository path), names (null: all of it, a namespace or dynamic import) }] */
function importsOf(file, text) {
    const found = [];
    for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g)) {
        found.push({ from: resolveSpec(file, m[2]), names: m[1].split(',').map(n => n.trim().split(/\s+as\s+/)[0]).filter(Boolean) });
    }
    for (const m of text.matchAll(/import\s*\*\s*as\s+\w+\s+from\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
        found.push({ from: resolveSpec(file, m[1] ?? m[2]), names: null });
    }
    return found;
}

/**
 * The files of the checks (checks, their helper libraries, the chain) that use a changed lib/ module: they import one of its exports
 * (from lib.mjs or from the module), or of a lib/ module that uses it, or all of lib.mjs (a namespace import)
 */
function libUsers(changedModules, files) {
    const modules = files.filter(isLibModule);
    const affected = new Set(changedModules);
    // lib/ modules that import an affected one are affected too (menus.mjs uses tree.mjs's rowByName)
    for (let grew = true; grew;) {
        grew = false;
        for (const module of modules) {
            if (affected.has(module) || !importsOf(module, read(module)).some(i => affected.has(i.from))) continue;
            affected.add(module);
            grew = true;
        }
    }
    const names = new Set([...affected].flatMap(module => ownExports(read(module))));
    const uses = used => used === null || used.some(name => names.has(name));
    const e2e = files.filter(file => file.startsWith('src/test/e2e/') && file.endsWith('.mjs') && !file.includes('/node_modules/') && !isLibModule(file) && file !== LIB)
        .map(file => ({ file, imports: importsOf(file, read(file)) }));
    const users = new Set(e2e.filter(({ imports }) => imports.some(({ from, names: used }) => (from === LIB || affected.has(from)) && uses(used))).map(({ file }) => file));
    // and the files that import such a helper library (a check through lib-refactor.mjs, expect.mjs)
    for (let grew = true; grew;) {
        grew = false;
        for (const { file, imports } of e2e) {
            if (users.has(file) || !imports.some(i => users.has(i.from))) continue;
            users.add(file);
            grew = true;
        }
    }
    // A script nothing imports that is no check (a probe, spike.mjs) has no checks to run: taken as changed, it would select every
    // check of the feature that lists it (probe-big-solution.mjs is among the Solution Explorer's checks)
    const imported = new Set(e2e.flatMap(({ imports }) => imports.map(i => i.from)));
    return [...users].filter(file => isCheck(file) || imported.has(file));
}

/**
 * What `changed` needs. `files`: the repository's files (to expand the globs).
 * @returns {{ features: string[], unit: string[], checks: string[], smoke: boolean, unmapped: string[] }}
 */
function select(changed, map, files, { fast = false } = {}) {
    const unit = new Set();
    const checks = new Set();
    const features = new Set();
    const unmapped = [];
    let smoke = false;
    // A changed helper module of the checks stands for the checks and helper files that use it (they are selected as if changed)
    const changedModules = changed.filter(file => isLibModule(file) && fs.existsSync(path.join(root, file)));
    const users = changedModules.length ? libUsers(changedModules, files) : [];
    for (const file of [...new Set([...changed, ...users])]) {
        let mapped = false;
        if (isUnitTest(file) && fs.existsSync(path.join(root, file))) {
            unit.add(file);
            mapped = true;
        } else if (isCheck(file) && fs.existsSync(path.join(root, file))) {
            checks.add(file);
            mapped = true;
        } else {
            for (const [name, feature] of Object.entries(map.features)) {
                const own = matches(file, feature.files);
                const checkLib = !own && matches(file, feature.checks);
                const testHelper = !own && !checkLib && matches(file, feature.unit);
                if (!own && !checkLib && !testHelper) continue;
                mapped = true;
                features.add(name);
                const tests = featureTests(feature, files);
                if (own || testHelper) tests.unit.forEach(test => unit.add(test));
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
    if (changed.some(file => /^src\/test\/e2e\/(check-[^/]+|lib[^/]*|lib\/[^/]+|[^/]+-lib)\.mjs$/.test(file) || file.startsWith('src/test/e2e/chain/'))
        && files.includes(assertionCoverage)) {
        unit.add(assertionCoverage);
    }
    // lib.mjs and its modules: their own test (the re-exports, the watchdog not started by an import)
    const libTest = 'src/test/unit/e2e/lib.test.ts';
    if (changed.some(file => file === LIB || isLibModule(file)) && files.includes(libTest)) unit.add(libTest);
    if (smoke) {
        files.filter(file => isUnitTest(file) && matches(file, map.hubs.smoke.unit)).forEach(test => unit.add(test));
        files.filter(file => isCheck(file) && matches(file, map.hubs.smoke.checks)).forEach(check => checks.add(check));
    }
    return {
        features: [...features].sort(),
        unit: [...unit].filter(file => !fast || !isDotnetTest(file)).sort(),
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

module.exports = { loadMap, repoFiles, select, featureTests, isUnitTest, isCheck, matches };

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
    console.log(`\nUnit tests (${result.unit.length}${fast ? ', without dotnet/MSBuild tests' : ''}):`);
    result.unit.forEach(file => console.log(`  ${file}`));
    console.log(`\nPlaywright checks (${result.checks.length}):`);
    result.checks.forEach(file => console.log(`  ${path.basename(file)}`));
    if (result.unit.length) console.log(`\nnpx vitest run --maxWorkers=4 ${result.unit.join(' ')}`);
    if (result.checks.length) console.log(`cd src/test/e2e && for c in ${result.checks.map(file => path.basename(file)).join(' ')}; do ./run.sh "$c"; done`);
}
