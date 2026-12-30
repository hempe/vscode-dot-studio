// The Playwright checks' README describes every check (docs/roadmap.md, before 1.5.0 ships); while the chain replaces the checks (1.9
// migration plan, section 2), every check still here is in kept-checks.json with the reason it stays, budgets.json names only checks
// that exist, and the chain's README names every chapter and side tour file.
import * as fs from 'fs';
import * as path from 'path';

const folder = path.join(__dirname, '../../e2e');

/** What is wrong with kept-checks.json for the check files `checks`: a check missing, a key naming no check, an empty reason */
export function keptProblems(kept: Record<string, unknown>, checks: string[]): string[] {
    const found: string[] = [];
    for (const name of checks) if (!(name in kept)) found.push(`${name} is not in kept-checks.json (a reason it stays: "stays: <why>" or "not migrated in 1.9 (Pn)")`);
    for (const [name, reason] of Object.entries(kept)) {
        if (!checks.includes(name)) found.push(`kept-checks.json: ${name} is no check file (deleted? take its entry out)`);
        else if (typeof reason !== 'string' || !reason.trim()) found.push(`kept-checks.json: ${name} has no reason`);
    }
    return found;
}

describe('Playwright README', () => {
    const readme = fs.readFileSync(path.join(folder, 'README.md'), 'utf8');
    const checks = fs.readdirSync(folder).filter(name => /^check-.*\.mjs$/.test(name)).sort();

    it('has checks to list', () => {
        expect(checks.length).toBeGreaterThan(0);
    });

    it('lists every check-*.mjs', () => {
        const missing = checks.filter(name => !readme.includes(`\`${name}\``));
        expect(missing).toEqual([]);
    });

    it('has no merge conflict markers', () => {
        expect(readme).not.toMatch(/^(<{7}|={7}|>{7})( |$)/m);
    });
});

describe('kept-checks.json', () => {
    const checks = fs.readdirSync(folder).filter(name => /^check-.*\.mjs$/.test(name)).sort();

    it('fails on a check missing, a key naming no check and an empty reason', () => {
        expect(keptProblems({ 'check-a.mjs': 'stays: x', 'check-gone.mjs': 'not migrated in 1.9 (P1)', 'check-c.mjs': ' ' }, ['check-a.mjs', 'check-b.mjs', 'check-c.mjs'])).toEqual([
            'check-b.mjs is not in kept-checks.json (a reason it stays: "stays: <why>" or "not migrated in 1.9 (Pn)")',
            'kept-checks.json: check-gone.mjs is no check file (deleted? take its entry out)',
            'kept-checks.json: check-c.mjs has no reason',
        ]);
    });

    it('gives every check still in src/test/e2e the reason it stays', () => {
        const kept = JSON.parse(fs.readFileSync(path.join(folder, 'kept-checks.json'), 'utf8'));
        expect(keptProblems(kept, checks)).toEqual([]);
    });
});

describe('budgets.json', () => {
    it('names existing checks only (a deleted check takes its entry with it)', () => {
        const budgets = JSON.parse(fs.readFileSync(path.join(folder, 'budgets.json'), 'utf8'));
        const stale = Object.keys(budgets).filter(key => key !== 'default' && !key.startsWith('_') && !fs.existsSync(path.join(folder, key)));
        expect(stale).toEqual([]);
    });
});

describe('the chain\'s README', () => {
    it('names every chapter and side tour file', () => {
        const chain = path.join(folder, 'chain');
        const readme = fs.readFileSync(path.join(chain, 'README.md'), 'utf8');
        const files = ['scenario', 'side'].flatMap(sub => fs.readdirSync(path.join(chain, sub)).filter(name => name.endsWith('.mjs')).map(name => `${sub}/${name}`));
        expect(files.length).toBeGreaterThan(10);
        expect(files.filter(file => !readme.includes(file))).toEqual([]);
    });
});
