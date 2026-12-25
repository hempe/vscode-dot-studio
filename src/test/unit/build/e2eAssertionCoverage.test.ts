/**
 * Every assertion of the old Playwright checks has an ID and, once its check is gone, a target (1.9 plan, section 2 "Old assertion
 * IDs"). src/test/e2e/chain/assertions.json is the inventory (`npm run generate:assertions`), src/test/e2e/chain/coverage/*.json map
 * old IDs to their targets (forms in coverage/README.md). This test fails when:
 *
 * - assertions.json is stale for a check that still exists (an old check changed: regenerate),
 * - an ID of a check file that no longer exists has no target,
 * - a `step:` target is not a step or assertion ID that list-ids.mjs prints,
 * - a `unit:` target's file or test name does not exist,
 * - and, so that a target cannot silently go stale: a coverage key that is no ID of the inventory, a `dup:` of an unknown ID, a
 *   `dropped:` without a reason, a target of another form, an ID mapped in two coverage files,
 * - a coverage file named after no chapter (`NN.json`), chapter part (`04b.json` for `scenario/04b-*.mjs`) or side tour
 *   (`side-cpm.json` for `side/cpm.mjs`).
 *
 * The inventory and list-ids are ESM modules: they run in a node child process (as in chainRunner.test.ts).
 */
import { describe, expect, it } from "vitest";

import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { pathToFileURL } from 'url';
import * as ts from 'typescript';

const REPO = resolve(__dirname, '../../../..');
const CHAIN = join(REPO, 'src/test/e2e/chain');

interface Entry { file: string; ids: string[] }
interface Inventory { checks: Record<string, Entry> }
interface Ids { steps: string[]; assertions: string[] }

function node(script: string): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CHAIN_SELFTEST: '1' } });
}

const moduleUrl = (file: string) => JSON.stringify(pathToFileURL(join(CHAIN, file)).href);

/** The IDs the check files below `e2eDir` have now (assertion-inventory.mjs's scan) */
function scan(e2eDir: string, repoRoot: string): Record<string, Entry> {
    return JSON.parse(node(`import { scan } from ${moduleUrl('assertion-inventory.mjs')};
process.stdout.write(JSON.stringify(scan(${JSON.stringify(e2eDir)}, ${JSON.stringify(repoRoot)})));`));
}

/** The step and assertion IDs of the scenario below `chainDir` (list-ids.mjs) */
function listIds(chainDir: string): Ids {
    return JSON.parse(node(`import { listIds } from ${moduleUrl('list-ids.mjs')};
process.stdout.write(JSON.stringify(await listIds(${JSON.stringify(chainDir)})));`));
}

/** The names a unit test can be given by: each test's own title and its full name (the describe titles and its title, by spaces) */
export function testNames(source: string): Set<string> {
    const file = ts.createSourceFile('x.test.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const names = new Set<string>();
    const base = (e: ts.Expression): string | undefined => ts.isIdentifier(e) ? e.text
        : ts.isPropertyAccessExpression(e) ? base(e.expression) : ts.isCallExpression(e) ? base(e.expression) : undefined; // it.only, it.each(...)
    const visit = (n: ts.Node, path: string[]) => {
        if (ts.isCallExpression(n) && n.arguments.length && (ts.isStringLiteral(n.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(n.arguments[0]))) {
            const kind = base(n.expression);
            const title = (n.arguments[0] as ts.StringLiteral).text;
            if (kind === 'describe') { n.arguments.slice(1).forEach(a => visit(a, [...path, title])); return; }
            if (kind === 'it' || kind === 'test') { names.add(title); names.add([...path, title].join(' ')); }
        }
        ts.forEachChild(n, c => visit(c, path));
    };
    visit(file, []);
    return names;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Everything wrong with the inventory and the coverage maps (see the header); [] when all is well */
export function problems({ repoRoot, e2eDir, chainDir }: { repoRoot: string; e2eDir: string; chainDir: string }): string[] {
    const found: string[] = [];
    const inventoryFile = join(chainDir, 'assertions.json');
    const inventory: Inventory = existsSync(inventoryFile) ? JSON.parse(readFileSync(inventoryFile, 'utf8')) : { checks: {} };
    const regenerate = 'run npm run generate:assertions';

    const current = scan(e2eDir, repoRoot);
    for (const [name, entry] of Object.entries(current)) {
        const known = inventory.checks[name];
        if (!known) found.push(`stale: ${entry.file} is not in assertions.json (${regenerate})`);
        else if (known.file !== entry.file || !same(known.ids, entry.ids)) found.push(`stale: the assertions of ${entry.file} changed (${regenerate})`);
    }
    for (const [name, entry] of Object.entries(inventory.checks)) {
        if (!(name in current) && existsSync(join(repoRoot, entry.file))) found.push(`stale: ${entry.file} has no assertions any more (${regenerate})`);
    }

    const allIds = new Set(Object.values(inventory.checks).flatMap(entry => entry.ids));
    const targets = new Map<string, string[]>();
    const coverageDir = join(chainDir, 'coverage');
    const coverageFiles = existsSync(coverageDir) ? readdirSync(coverageDir).filter(n => n.endsWith('.json')).sort() : [];
    const where = new Map<string, string>();
    const listing = (sub: string) => existsSync(join(chainDir, sub)) ? readdirSync(join(chainDir, sub)).filter(n => n.endsWith('.mjs')) : [];
    const scenarioFiles = listing('scenario');
    const sideFiles = listing('side');
    const naming = '(a coverage file is NN.json, NNx.json for scenario/NNx-*.mjs, or side-<name>.json for side/<name>.mjs)';
    for (const name of coverageFiles) {
        const chapter = /^(\d{2})\.json$/.exec(name);
        const part = /^(\d{2}[a-z])\.json$/.exec(name);
        const side = /^side-([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/.exec(name);
        if (chapter) {
            if (!scenarioFiles.some(file => file.startsWith(chapter[1]) && /^\d{2}[a-z]?-/.test(file))) found.push(`coverage/${name}: no chapter scenario/${chapter[1]}*.mjs ${naming}`);
        } else if (part) {
            if (!scenarioFiles.some(file => file.startsWith(`${part[1]}-`))) found.push(`coverage/${name}: no chapter part scenario/${part[1]}-*.mjs ${naming}`);
        } else if (side) {
            if (!sideFiles.includes(`${side[1]}.mjs`)) found.push(`coverage/${name}: no side tour side/${side[1]}.mjs ${naming}`);
        } else {
            found.push(`coverage/${name}: names no chapter, chapter part or side tour ${naming}`);
        }
    }
    for (const name of coverageFiles) {
        const map: Record<string, string | string[]> = JSON.parse(readFileSync(join(coverageDir, name), 'utf8'));
        for (const [id, target] of Object.entries(map)) {
            if (where.has(id)) found.push(`coverage/${name}: ${id} is mapped in coverage/${where.get(id)} too`);
            where.set(id, name);
            targets.set(id, Array.isArray(target) ? target : [target]);
            if (!allIds.has(id)) found.push(`coverage/${name}: ${id} is no ID in assertions.json (a label changed? map the new ID)`);
        }
    }

    for (const entry of Object.values(inventory.checks)) {
        if (existsSync(join(repoRoot, entry.file))) continue;
        for (const id of entry.ids) if (!targets.get(id)?.length) found.push(`no target: ${id} (${entry.file} is deleted)`);
    }

    let ids: Ids | undefined;
    const names = new Map<string, Set<string>>();
    for (const [id, list] of targets) {
        for (const target of list) {
            const at = `coverage/${where.get(id)}: ${id} → ${target}`;
            const colon = target.indexOf(':');
            const kind = colon < 0 ? '' : target.slice(0, colon);
            const value = target.slice(colon + 1);
            if (kind === 'step') {
                ids ??= listIds(chainDir);
                if (!ids.assertions.includes(value) && !ids.steps.includes(value)) found.push(`${at}: no such step or assertion in the scenario`);
            } else if (kind === 'unit') {
                const sep = value.indexOf('::');
                const file = sep < 0 ? value : value.slice(0, sep);
                const test = sep < 0 ? '' : value.slice(sep + 2);
                if (!file || !test) { found.push(`${at}: write unit:<file>::<test name>`); continue; }
                const path = join(repoRoot, file);
                if (!existsSync(path)) { found.push(`${at}: no file ${file}`); continue; }
                if (!names.has(path)) names.set(path, testNames(readFileSync(path, 'utf8')));
                if (!names.get(path)!.has(test)) found.push(`${at}: no test "${test}" in ${file}`);
            } else if (kind === 'dup') {
                if (!allIds.has(value) || value === id) found.push(`${at}: dup: needs another ID of assertions.json`);
            } else if (kind === 'dropped') {
                if (!value.trim()) found.push(`${at}: dropped: needs a reason (and the user's OK, listed in the PR)`);
            } else {
                found.push(`${at}: a target is step:, unit:, dup: or dropped:`);
            }
        }
    }
    return found;
}

describe('e2e assertion coverage', () => {
    it('every assertion of the old checks has an ID in assertions.json and every target exists', () => {
        expect(problems({ repoRoot: REPO, e2eDir: join(REPO, 'src/test/e2e'), chainDir: CHAIN })).toEqual([]);
    });

    describe('fails', () => {
        /** A fake repository: src/test/e2e with the given checks, the chain folder with assertions.json, coverage files, a chapter */
        function fake({ checks = {}, inventory, coverage = {}, files = {} }: {
            checks?: Record<string, string>; inventory?: Inventory; coverage?: Record<string, object>; files?: Record<string, string>;
        }) {
            const repoRoot = mkdtempSync(join(tmpdir(), 'e2e-coverage-'));
            const e2eDir = join(repoRoot, 'src/test/e2e');
            const chainDir = join(e2eDir, 'chain');
            const write = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
            for (const [name, text] of Object.entries(checks)) write(join(e2eDir, name), text);
            for (const [name, text] of Object.entries(files)) write(join(repoRoot, name), text);
            for (const [name, map] of Object.entries(coverage)) write(join(chainDir, 'coverage', name), JSON.stringify(map));
            write(join(chainDir, 'scenario/01-demo.mjs'), `export default { id: 1, title: 'Demo', from: 'empty', steps: [
                { id: '1.1', title: 'one', budget: 10, run: async () => {}, expect: [{ id: '1.1/shown', check: async () => ({ ok: true }) }] }] };\n`);
            write(join(chainDir, 'scenario/02-demo.mjs'), `export default { id: 2, title: 'Demo 2', from: 'checkpoint-1', steps: [] };\n`);
            const dir = { repoRoot, e2eDir, chainDir };
            const generated: Inventory = inventory ?? { checks: scan(e2eDir, repoRoot) };
            write(join(chainDir, 'assertions.json'), JSON.stringify(generated));
            return dir;
        }
        const deleted: Inventory = { checks: { gone: { file: 'src/test/e2e/check-gone.mjs', ids: ['gone:the row shows', 'gone:the row shows#2'] } } };

        it('on nothing in a consistent fake tree', () => {
            expect(problems(fake({ checks: { 'check-a.mjs': `check('a', true);\n` } }))).toEqual([]);
        });

        it('when a check that still exists changed (stale inventory)', () => {
            const dir = fake({ checks: { 'check-a.mjs': `check('a', true);\n` } });
            writeFileSync(join(dir.e2eDir, 'check-a.mjs'), `check('a', true);\ncheck('b', true);\n`);
            writeFileSync(join(dir.e2eDir, 'check-new.mjs'), `check('n', true);\n`);
            expect(problems(dir)).toEqual([
                'stale: the assertions of src/test/e2e/check-a.mjs changed (run npm run generate:assertions)',
                'stale: src/test/e2e/check-new.mjs is not in assertions.json (run npm run generate:assertions)',
            ]);
        });

        it('when a deleted check has IDs without a target', () => {
            const dir = fake({ inventory: deleted, coverage: { '01.json': { 'gone:the row shows': 'step:1.1/shown' } } });
            expect(problems(dir)).toEqual(['no target: gone:the row shows#2 (src/test/e2e/check-gone.mjs is deleted)']);
        });

        it('when a step: target is not in the scenario', () => {
            const dir = fake({ inventory: deleted, coverage: { '01.json': { 'gone:the row shows': 'step:1.1/shown', 'gone:the row shows#2': ['step:1.1/run', 'step:1.9/nowhere'] } } });
            expect(problems(dir)).toEqual(['coverage/01.json: gone:the row shows#2 → step:1.9/nowhere: no such step or assertion in the scenario']);
        });

        it('when a unit: target\'s file or test name does not exist', () => {
            const dir = fake({
                inventory: deleted,
                files: { 'src/x.test.ts': `describe('rows', () => { it('show the name', () => {}); });\n` },
                coverage: { '01.json': { 'gone:the row shows': 'unit:src/x.test.ts::rows show the name', 'gone:the row shows#2': ['unit:src/x.test.ts::show the size', 'unit:src/y.test.ts::show the name'] } },
            });
            expect(problems(dir)).toEqual([
                'coverage/01.json: gone:the row shows#2 → unit:src/x.test.ts::show the size: no test "show the size" in src/x.test.ts',
                'coverage/01.json: gone:the row shows#2 → unit:src/y.test.ts::show the name: no file src/y.test.ts',
            ]);
        });

        it('when a coverage file names no chapter, chapter part or side tour', () => {
            const side = `export default { id: 'S-demo', title: 'Demo', from: 'contoso', steps: [{ id: 'S-demo.1', title: 'one', budget: 10, run: async () => {} }] };\n`;
            const dir = fake({
                inventory: deleted,
                files: { 'src/test/e2e/chain/side/demo.mjs': side, 'src/test/e2e/chain/scenario/01b-more.mjs': `export default { id: 1, title: 'Demo', from: 'empty', steps: [] };\n` },
                coverage: {
                    '01.json': {}, '01b.json': {}, 'side-demo.json': { 'gone:the row shows': 'dropped:shown elsewhere', 'gone:the row shows#2': 'dropped:shown elsewhere' },
                    '03.json': {}, '01c.json': {}, 'side-cpm.json': {}, 'misc.json': {},
                },
            });
            expect(problems(dir)).toEqual([
                'coverage/01c.json: no chapter part scenario/01c-*.mjs (a coverage file is NN.json, NNx.json for scenario/NNx-*.mjs, or side-<name>.json for side/<name>.mjs)',
                'coverage/03.json: no chapter scenario/03*.mjs (a coverage file is NN.json, NNx.json for scenario/NNx-*.mjs, or side-<name>.json for side/<name>.mjs)',
                'coverage/misc.json: names no chapter, chapter part or side tour (a coverage file is NN.json, NNx.json for scenario/NNx-*.mjs, or side-<name>.json for side/<name>.mjs)',
                'coverage/side-cpm.json: no side tour side/cpm.mjs (a coverage file is NN.json, NNx.json for scenario/NNx-*.mjs, or side-<name>.json for side/<name>.mjs)',
            ]);
        });

        it('when a coverage key, dup: or dropped: does not hold up', () => {
            const dir = fake({
                inventory: deleted,
                coverage: {
                    '01.json': { 'gone:the row shows': 'dup:gone:nothing', 'gone:the row shows#2': 'dropped:', 'gone:renamed': 'step:1.1' },
                    '02.json': { 'gone:the row shows': 'elsewhere' },
                },
            });
            expect(problems(dir)).toEqual([
                'coverage/01.json: gone:renamed is no ID in assertions.json (a label changed? map the new ID)',
                'coverage/02.json: gone:the row shows is mapped in coverage/01.json too',
                'coverage/02.json: gone:the row shows → elsewhere: a target is step:, unit:, dup: or dropped:',
                'coverage/01.json: gone:the row shows#2 → dropped:: dropped: needs a reason (and the user\'s OK, listed in the PR)',
            ]);
        });
    });

    describe('the IDs', () => {
        const ids = (text: string, file = 'check-demo.mjs') => {
            const dir = mkdtempSync(join(tmpdir(), 'e2e-ids-'));
            writeFileSync(join(dir, file), text);
            return scan(dir, dir)[file.replace(/^check-/, '').replace(/\.mjs$/, '')]?.ids ?? [];
        };

        it('take the label as written: a string\'s text, a template with its ${...}, repeats numbered', () => {
            expect(ids(['check(\'a row\', ok);', 'check("a row", ok);', 'check(`[${format}] the  tab\n   opens`, ok);', 'check(on ? \'on\' : \'off\', ok);', 'check(`plain`, ok);', 'check(\'a row\', ok);'].join('\n')))
                .toEqual(['demo:a row', 'demo:a row#2', 'demo:[${format}] the tab opens', 'demo:on ? \'on\' : \'off\'', 'demo:plain', 'demo:a row#3']);
        });

        it('count a wrapper\'s calls, not the check inside it, also when another module exports it', () => {
            const dir = mkdtempSync(join(tmpdir(), 'e2e-ids-'));
            writeFileSync(join(dir, 'lib-x.mjs'), 'export function checkStop(name, ok) { if (skip) return; check(name, ok); }\nexport function other() { check(\'lib row\', true); }\n');
            writeFileSync(join(dir, 'check-y.mjs'), 'const expect2 = async (label, x) => { check(label, x); };\ncheckStop(\'stops\', ok);\nawait expect2(\'maps\', ok);\n(vs ? checkStop : check)(`${l}: stops`, ok);\nit.check();\n');
            expect(scan(dir, dir)).toEqual({
                'lib-x': { file: 'lib-x.mjs', ids: ['lib-x:lib row'] },
                y: { file: 'check-y.mjs', ids: ['y:stops', 'y:maps', 'y:${l}: stops'] },
            });
        });

        it('count the calls of expect.mjs\'s wrappers (verify, checkEventually) in the checks', () => {
            const dir = mkdtempSync(join(tmpdir(), 'e2e-ids-'));
            writeFileSync(join(dir, 'expect.mjs'), 'export async function verify(name, assertions) { try { await assertions(); check(name, true); } catch (e) { check(name, false); } }\nexport async function checkEventually(name, probe) { check(name, await probe()); }\n');
            writeFileSync(join(dir, 'check-y.mjs'), 'await verify(\'the button starts unpressed\', () => {});\nawait checkEventually(\'Old shows\', () => true);\n');
            expect(scan(dir, dir)).toEqual({ y: { file: 'check-y.mjs', ids: ['y:the button starts unpressed', 'y:Old shows'] } });
        });

        it('stop at files that are no checks or helpers', () => {
            expect(ids('check(\'x\', ok);', 'probe-demo.mjs')).toEqual([]);
        });
    });
});
