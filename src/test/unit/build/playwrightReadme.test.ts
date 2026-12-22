// The Playwright checks' README describes every check (docs/roadmap.md, before 1.5.0 ships)
import * as fs from 'fs';
import * as path from 'path';

const folder = path.join(__dirname, '../../../../scripts/spikes/playwright');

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
