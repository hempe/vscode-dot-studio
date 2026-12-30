/**
 * src/test/e2e/ci-chunks.mjs: the macOS jobs of playwright.yml, several checks each. The module is ESM, so the cases run in a node child process.
 */
import { spawnSync } from 'child_process';
import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const e2e = resolve(__dirname, '../../e2e');
const moduleUrl = pathToFileURL(join(e2e, 'ci-chunks.mjs')).href;

type Chunks = { checks: string[]; timeouts: Record<string, number> };
function chunk(checks: string[], budgets: Record<string, number>, cap: number): Chunks {
    const script = `import { chunk } from ${JSON.stringify(moduleUrl)};
process.stdout.write(JSON.stringify(chunk(${JSON.stringify(checks)}, ${JSON.stringify(budgets)}, ${cap})));`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    if (child.status !== 0) throw new Error(child.stderr);
    return JSON.parse(child.stdout);
}

describe('ci-chunks', () => {
    const budgets = { default: 10, 'check-a.mjs': 30, 'check-b.mjs': 25, 'check-c.mjs': 5, 'check-long.mjs': 70 };

    it('fills jobs up to the cap, a longer check alone, each check once', () => {
        const r = chunk(['check-a.mjs', 'check-b.mjs', 'check-c.mjs', 'check-d.mjs', 'check-long.mjs', 'check-a.mjs'], budgets, 60);
        expect(r.checks).toEqual(['check-long.mjs', 'check-a.mjs check-b.mjs check-c.mjs', 'check-d.mjs']);
        // budget + 3 per check, + 10 for the setup
        expect(r.timeouts).toEqual({ 'check-long.mjs': 83, 'check-a.mjs check-b.mjs check-c.mjs': 79, 'check-d.mjs': 23 });
    });

    it('keeps the checks with a setup step of their own in jobs of their own', () => {
        const r = chunk(['check-vscodium.mjs', 'check-restricted-mode.mjs', 'check-c.mjs'], budgets, 60);
        expect(r.checks).toEqual(['check-restricted-mode.mjs', 'check-vscodium.mjs', 'check-c.mjs']);
    });

    it('the macOS set (macos-checks.txt) names existing checks, each once, and fits in a few jobs', () => {
        const set = readFileSync(join(e2e, 'macos-checks.txt'), 'utf8').split('\n').filter(Boolean);
        expect(new Set(set).size).toBe(set.length);
        for (const name of set) expect(readdirSync(e2e)).toContain(name);
        const real = JSON.parse(readFileSync(join(e2e, 'budgets.json'), 'utf8'));
        expect(chunk(set, real, 60).checks.length).toBeLessThanOrEqual(6);
    });

    it('every check of src/test/e2e gets a job within GitHub\'s 6-hour limit', () => {
        const all = readdirSync(e2e).filter(name => /^check-.*\.mjs$/.test(name));
        const real = JSON.parse(readFileSync(join(e2e, 'budgets.json'), 'utf8'));
        const r = chunk(all, real, 60);
        expect(r.checks.flatMap(c => c.split(' ')).sort()).toEqual(all.sort());
        expect(Math.max(...Object.values(r.timeouts))).toBeLessThanOrEqual(360);
    });
});
