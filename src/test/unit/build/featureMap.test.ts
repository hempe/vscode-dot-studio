// features.json maps every source file, jest test and Playwright check to a feature, so `npm run affected` (scripts/affected.js)
// can pick the tests a change needs. A new file outside every feature's globs fails here: add it to its feature (or to core).
import * as path from 'path';

interface Feature { files?: string[]; jest?: string[]; checks?: string[]; chain?: string[] }
interface FeatureMap { hubs: { files: string[]; smoke: { jest: string[]; checks: string[]; chain?: string[] } }; features: Record<string, Feature> }
interface Selection { features: string[]; jest: string[]; checks: string[]; chain: string[]; smoke: boolean; unmapped: string[] }

const affected = require(path.join(__dirname, '../../../../scripts/affected.js')) as {
    loadMap(): FeatureMap;
    repoFiles(): string[];
    select(changed: string[], map: FeatureMap, files: string[], options?: { fast?: boolean }): Selection;
    isJestTest(file: string): boolean;
    isCheck(file: string): boolean;
    matches(file: string, globs: string[] | undefined): boolean;
    chainIdOf(file: string): string | undefined;
    chainList(ids: string[]): string;
};

describe('features.json', () => {
    const map = affected.loadMap();
    const files = affected.repoFiles();
    const features = Object.values(map.features);
    const inAnyFeature = (file: string, key: keyof Feature) => features.some(feature => affected.matches(file, feature[key]));

    it('has a core feature and the repository files', () => {
        expect(map.features.core).toBeDefined();
        expect(files).toContain('src/extension.ts');
    });

    it('every source file belongs to a feature (or core)', () => {
        const source = files.filter(file => file.startsWith('src/') && !file.startsWith('src/test/') && !file.startsWith('src/__fixtures__/') && !affected.isJestTest(file));
        expect(source.length).toBeGreaterThan(300);
        expect(source.filter(file => !inAnyFeature(file, 'files'))).toEqual([]);
    });

    it('every jest test file is a test of a feature', () => {
        const tests = files.filter(affected.isJestTest);
        expect(tests.length).toBeGreaterThan(300);
        expect(tests.filter(test => !inAnyFeature(test, 'jest') && !inAnyFeature(test, 'files'))).toEqual([]);
    });

    it('every Playwright check is a check of a feature', () => {
        const checks = files.filter(affected.isCheck);
        expect(checks.length).toBeGreaterThan(50);
        expect(checks.filter(check => !inAnyFeature(check, 'checks'))).toEqual([]);
    });

    it('every other file of the tests (helpers, check libraries, the runner) belongs to a feature or is a hub', () => {
        const helpers = files.filter(file => file.startsWith('src/test/') && !affected.isJestTest(file) && !affected.isCheck(file) && !file.includes('/node_modules/'));
        expect(helpers.filter(file => !inAnyFeature(file, 'files') && !inAnyFeature(file, 'jest') && !inAnyFeature(file, 'checks')
            && !affected.matches(file, map.hubs.files))).toEqual([]);
    });

    it('every chapter and side tour of the chain is a chain entry of a feature, by the ID its file name gives', () => {
        // the IDs the chapter modules declare, by file (runner/scenario.mjs loads them without VS Code)
        const chainDir = path.join(__dirname, '../../e2e/chain');
        const script = `import { loadScenario } from ${JSON.stringify(require('url').pathToFileURL(path.join(chainDir, 'runner/scenario.mjs')).href)};
const out = {}; for (const c of await loadScenario(${JSON.stringify(chainDir)})) for (const f of c.files) out[f] = String(c.id);
process.stdout.write(JSON.stringify(out));`;
        const declared: Record<string, string> = JSON.parse(require('child_process').execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, CHAIN_SELFTEST: '1' } }));
        expect(Object.keys(declared).length).toBeGreaterThan(10);
        const ids = new Set(features.flatMap(feature => feature.chain ?? []));
        const problems: string[] = [];
        for (const [file, id] of Object.entries(declared)) {
            const derived = affected.chainIdOf(`src/test/e2e/chain/${file}`);
            if (derived !== id) problems.push(`${file}: declares ${id}, its file name gives ${derived}`);
            if (!ids.has(id)) problems.push(`${file}: ${id} is in no feature's "chain"`);
        }
        expect(problems).toEqual([]);
    });

    it('chain entries are chapter numbers or S-<name>', () => {
        const bad = Object.entries(map.features).flatMap(([name, feature]) => (feature.chain ?? []).filter(id => !/^(\d+|S-[a-z0-9]+(-[a-z0-9]+)*)$/.test(id)).map(id => `${name}: ${id}`));
        expect(bad).toEqual([]);
        expect(map.hubs.smoke.chain).toEqual(['0', '2']);
    });

    it('every glob matches a file (no entry left behind by a rename)', () => {
        const stale: string[] = [];
        const check = (where: string, globs: string[] | undefined) => (globs ?? []).forEach(glob => {
            // A ! glob (takes files out) is stale when what it takes out is gone
            if (!files.some(file => affected.matches(file, [glob.replace(/^!/, '')]))) stale.push(`${where}: ${glob}`);
        });
        Object.entries(map.features).forEach(([name, feature]) => {
            check(`${name}.files`, feature.files);
            check(`${name}.jest`, feature.jest);
            check(`${name}.checks`, feature.checks);
        });
        check('hubs.files', map.hubs.files);
        check('hubs.smoke.jest', map.hubs.smoke.jest);
        check('hubs.smoke.checks', map.hubs.smoke.checks);
        expect(stale).toEqual([]);
    });
});

describe('npm run affected', () => {
    const map = affected.loadMap();
    const files = affected.repoFiles();
    const select = (...changed: string[]) => affected.select(changed, map, files);

    it('a change in one feature selects that feature\'s tests and checks, not others', () => {
        const result = select('src/services/resx/resxDocument.ts');
        expect(result.features).toEqual(['resx']);
        expect(result.jest).toContain('src/test/unit/webview/providers/ResxEditorProvider.test.ts');
        expect(result.jest.filter(test => test.includes('/nuget'))).toEqual([]);
        expect(result.checks).toEqual([]);
        expect(result.chain).toEqual(['5', '8']);
        expect(result.smoke).toBe(false);
    });

    it('a co-located spec belongs to the feature of its folder', () => {
        expect(select('src/features/httpClient/send.ts').jest).toContain('src/features/httpClient/send.spec.ts');
    });

    it('a changed test file or check selects itself', () => {
        const result = select('src/test/unit/services/resx/resxErrors.test.ts', 'src/test/e2e/check-error-list-live-fsharp.mjs');
        expect(result.jest).toEqual(['src/test/unit/build/e2eAssertionCoverage.test.ts', 'src/test/unit/services/resx/resxErrors.test.ts']);
        expect(result.checks).toEqual(['src/test/e2e/check-error-list-live-fsharp.mjs']);
    });

    it('a helper of the checks selects the checks of its feature', () => {
        const result = select('src/test/e2e/lib-testing.mjs');
        expect(result.checks).toContain('src/test/e2e/check-net472-tests.mjs');
        expect(result.chain).toContain('S-test-frameworks');
        expect(result.jest).toEqual(['src/test/unit/build/e2eAssertionCoverage.test.ts']);
    });

    it('a helper module of lib.mjs selects the checks that use its helpers, not every check', () => {
        const checks = files.filter(affected.isCheck);
        const nuget = select('src/test/e2e/lib/nuget.mjs');
        expect(nuget.checks).toEqual(expect.arrayContaining(['src/test/e2e/check-nuget-sources.mjs', 'src/test/e2e/check-nuget-block-updates.mjs']));
        expect(nuget.checks).not.toContain('src/test/e2e/check-drag-drop.mjs');
        // probe-big-solution.mjs uses startFeed but is no helper library (nothing imports it): not the Solution Explorer's checks
        expect(nuget.checks).not.toContain('src/test/e2e/check-watchers-paths.mjs');
        expect(nuget.checks.length).toBeLessThan(checks.length / 2);
        expect(nuget.smoke).toBe(false);
        expect(nuget.unmapped).toEqual([]);
        const drag = select('src/test/e2e/lib/drag.mjs');
        // the drag and drop checks moved into the chain (S-drag-drop); no check left uses drag.mjs
        expect(drag.checks).not.toContain('src/test/e2e/check-nuget-sources.mjs');
        expect(drag.jest).toEqual(expect.arrayContaining(['src/test/unit/build/e2eAssertionCoverage.test.ts', 'src/test/unit/e2e/lib.test.ts']));
        // through a helper library: cpm-lib.mjs uses startFeed, check-cpm-global-uninstall.mjs only imports cpm-lib.mjs's helpers
        expect(nuget.checks).toContain('src/test/e2e/check-cpm-global-uninstall.mjs');
        // a module that another module uses selects that one's users too: menus.mjs uses tree.mjs's rowByName
        expect(select('src/test/e2e/lib/tree.mjs').checks).toEqual(expect.arrayContaining(select('src/test/e2e/lib/menus.mjs').checks));
    });

    it('a hub file adds the smoke set', () => {
        const result = select('src/core/Solution.ts');
        expect(result.smoke).toBe(true);
        expect(result.checks).toContain('src/test/e2e/check-activation.mjs');
        expect(result.chain).toEqual(expect.arrayContaining(['0', '2']));
        expect(result.jest).toContain('src/test/unit/build/webviewBundle.test.ts');
    });

    it('a translation selects the core tests that check translations', () => {
        expect(select('l10n/bundle.l10n.zh-cn.json').jest).toContain('src/test/unit/core/i18nCoverage.test.ts');
    });

    it('--fast leaves out the tests that run dotnet', () => {
        const all = affected.select(['src/services/project/items/projectItems.ts'], map, files);
        const fast = affected.select(['src/services/project/items/projectItems.ts'], map, files, { fast: true });
        expect(all.jest.some(test => test.endsWith('.msbuild.test.ts'))).toBe(true);
        expect(fast.jest.some(test => test.endsWith('.msbuild.test.ts'))).toBe(false);
    });

    it('a changed check, check library or chain file adds the assertion inventory test', () => {
        const coverage = 'src/test/unit/build/e2eAssertionCoverage.test.ts';
        expect(select('src/test/e2e/check-drag-drop.mjs').jest).toContain(coverage);
        expect(select('src/test/e2e/lib.mjs').jest).toContain(coverage);
        expect(select('src/test/e2e/chain/scenario/00-smoke.mjs').jest).toContain(coverage);
        expect(select('src/services/resx/resxDocument.ts').jest).not.toContain(coverage);
    });

    it('a glob with ! takes files out of the feature\'s other globs', () => {
        expect(affected.matches('src/core/Solution.ts', ['src/core/**', '!src/core/solutionFolderEditor.ts'])).toBe(true);
        expect(affected.matches('src/core/solutionFolderEditor.ts', ['src/core/**', '!src/core/solutionFolderEditor.ts'])).toBe(false);
        expect(affected.matches('src/core/solutionFolderEditor.ts', ['!src/core/Solution.ts'])).toBe(false);
    });

    it('a change in a solution file editor selects the solution file edits, not core and the whole Solution Explorer', () => {
        for (const file of ['src/handlers/SlnEditor.ts', 'src/handlers/SlnxEditor.ts', 'src/handlers/ISolutionEditor.ts', 'src/core/solutionFolderEditor.ts',
            'src/parsers/projectRename.ts', 'src/parsers/solutionFileEditor.ts', 'src/parsers/solutionXFileEditor.ts']) {
            const result = select(file);
            expect({ file, features: result.features }).toEqual({ file, features: ['solution-file-edits'] });
            expect(result.jest).toEqual(expect.arrayContaining(['src/test/unit/handlers/solutionEditor.contract.test.ts', 'src/parsers/solutionFileEditor.spec.ts']));
            expect(result.jest.length).toBeLessThan(40);
            expect(result.chain).toEqual(expect.arrayContaining(['2', 'S-drag-drop']));
            expect(result.checks.length).toBeLessThan(15);
        }
    });

    it('the chain: a feature\'s change selects its chapters and side tours, a chapter file itself, the runner and hubs chapters 0 and 2', () => {
        expect(select('src/services/resx/resxDocument.ts').chain).toEqual(['5', '8']);
        expect(select('src/test/e2e/chain/scenario/04-nuget.mjs').chain).toEqual(['4']);
        expect(select('src/test/e2e/chain/side/ef6.mjs').chain).toEqual(['S-ef6']);
        expect(select('src/test/e2e/chain/runner/steps.mjs').chain).toEqual(['0', '2']);
        expect(select('src/core/Solution.ts').chain).toEqual(expect.arrayContaining(['0', '2']));
        expect(affected.chainIdOf('src/test/e2e/chain/scenario/04b-cpm.mjs')).toBe('4');
        expect(affected.chainIdOf('src/test/e2e/chain/side/microsoft-csharp.mjs')).toBe('S-microsoft-csharp');
        expect(affected.chainIdOf('src/test/e2e/chain/runner/steps.mjs')).toBeUndefined();
        expect(affected.chainList(['S-cpm', '10', '4', '0', 'S-chinese', '4'])).toBe('0,4,10,S-chinese,S-cpm');
    });

    it('lists a file of no feature', () => {
        expect(select('some/new/place.txt').unmapped).toEqual(['some/new/place.txt']);
    });
});
