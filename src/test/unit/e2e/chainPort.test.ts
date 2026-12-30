/**
 * src/test/e2e/chain/port.mjs (`npm run chain:port`): the skeleton of a lift and shift of an old check into the chain (the migration
 * plan, section 3): a step per part, check(...) as ctx.record, the coverage entries with the IDs assertion-inventory.mjs gives. The
 * modules are ESM: each case runs in a node child process, as chainRunner.test.ts does.
 */
import { execFile } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const chain = resolve(__dirname, '../../e2e/chain');
const url = (name: string) => pathToFileURL(resolve(chain, name)).href;

function run(body: string): Promise<any> {
    const dir = mkdtempSync(resolve(tmpdir(), 'chain-port-'));
    const script = `import * as P from ${JSON.stringify(url('port.mjs'))};
import * as I from ${JSON.stringify(url('assertion-inventory.mjs'))};
import * as scenario from ${JSON.stringify(url('runner/scenario.mjs'))};
import * as fs from 'node:fs'; import { join } from 'node:path'; import { pathToFileURL } from 'node:url';
const dir = ${JSON.stringify(dir)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { maxBuffer: 10 * 1024 * 1024 },
        (error, stdout, stderr) => error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

/** A small check with a setup, an assertion outside the parts, two parts, a repeated label, a loop label and a wrapper call */
const CHECK = `// a fake check
import { prepareWorkspace, launch, check, part } from './lib.mjs';
import { checkEventually } from './expect.mjs';
const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
try {
    check('the window opens', !!win);
    await part('the tree', async () => {
        check('the tree shows Contoso', true, 'rows');
        check('the tree shows Contoso', true);
        await checkEventually('a row appears', () => 1, v => v === 1);
    });
    for (const format of ['sln', 'slnx']) {
        await part(\`\${format}: rename\`, async () => {
            check(\`\${format}: the file follows\`, format.length > 0);
        });
    }
} finally { await app.close(); }
`;

const EXPECT_MJS = 'export async function checkEventually(name, probe, ok) { const value = await probe(); check(name, ok(value)); return { value }; }\n';

describe('chain:port', () => {
    it('makes slugs of labels: lower case, six words, no ${...}, not a slug of the runner', async () => {
        const r = await run(`return ['The tree shows Contoso.slnx (and more words here)', '\${format}: the file follows', '!!!', 'run', 'Prüfung 测试 ok'].map(P.slugOf);`);
        expect(r).toEqual(['the-tree-shows-contoso-slnx-and', 'the-file-follows', 'assertion', 'run-check', 'prufung-ok']);
    });

    it('writes a step per part (and one for the assertions outside them), check() as ctx.record, and the IDs of assertions.json', async () => {
        const r = await run(`
            fs.writeFileSync(join(dir, 'check-fake.mjs'), ${JSON.stringify(CHECK)});
            fs.writeFileSync(join(dir, 'expect.mjs'), ${JSON.stringify(EXPECT_MJS)});
            const shared = I.sharedWrappers(dir);
            const p = P.portCheck(fs.readFileSync(join(dir, 'check-fake.mjs'), 'utf8'), { file: 'check-fake.mjs', chapter: 'S-fake', first: 1, shared, minutes: 6 });
            return { steps: p.steps, coverage: p.coverage, ids: I.scan(dir, dir).fake.ids, todo: p.todo.length, module: p.module };`);
        expect(r.steps).toEqual([
            { id: 'S-fake.1', title: 'fake: setup and what is outside the parts', slugs: ['the-window-opens'] },
            { id: 'S-fake.2', title: 'the tree', slugs: ['the-tree-shows-contoso', 'the-tree-shows-contoso-2', 'a-row-appears'] },
            { id: 'S-fake.3', title: '${format}: rename', slugs: ['the-file-follows'] },
        ]);
        // exactly the IDs the inventory gives the check, each to a step of the skeleton
        expect(Object.keys(r.coverage)).toEqual(r.ids);
        expect(r.coverage).toEqual({
            'fake:the window opens': 'step:S-fake.1/the-window-opens',
            'fake:the tree shows Contoso': 'step:S-fake.2/the-tree-shows-contoso',
            'fake:the tree shows Contoso#2': 'step:S-fake.2/the-tree-shows-contoso-2',
            'fake:a row appears': 'step:S-fake.2/a-row-appears',
            'fake:${format}: the file follows': 'step:S-fake.3/the-file-follows',
        });
        expect(r.todo).toBe(2); // the wrapper call, the label with ${format}
        expect(r.module).toContain("ctx.record('the-tree-shows-contoso', true, 'rows');");
        expect(r.module).toContain("/* TODO chain:port: record 'a-row-appears' (wrapper checkEventually) */ checkEventually('a row appears'");
        expect(r.module).toContain("expect: recorded(['the-tree-shows-contoso', 'the-tree-shows-contoso-2', 'a-row-appears']),");
        expect(r.module).toContain('budget: 120,');
        expect(r.module).toContain('NOT RUNNABLE AS IT IS');
        expect(r.module).not.toMatch(/^import \{ prepareWorkspace/m);
    });

    it('the module it writes passes the scenario validation (recorded slugs prefixed with their step, as the runner does)', async () => {
        const r = await run(`
            fs.writeFileSync(join(dir, 'check-fake.mjs'), ${JSON.stringify(CHECK)});
            fs.writeFileSync(join(dir, 'expect.mjs'), ${JSON.stringify(EXPECT_MJS)});
            const p = P.portCheck(fs.readFileSync(join(dir, 'check-fake.mjs'), 'utf8'), { file: 'check-fake.mjs', chapter: 'S-fake', first: 1, shared: I.sharedWrappers(dir) });
            // the module imports ../steps-lib.mjs: its recorded() as steps-lib.mjs has it (the validation prefixes the step's ID)
            fs.mkdirSync(join(dir, 'chain/side'), { recursive: true });
            fs.writeFileSync(join(dir, 'chain/steps-lib.mjs'), 'export const recorded = slugs => slugs.map(slug => ({ id: slug, recorded: true, check: async ctx => ctx.recorded(slug) }));\\n');
            fs.writeFileSync(join(dir, 'chain/side/fake.mjs'), p.module);
            const chapter = (await import(pathToFileURL(join(dir, 'chain/side/fake.mjs')).href)).default;
            const v = scenario.validateScenario([{ file: 'side/fake.mjs', chapter }]);
            return [...v.errors, ...v.chapters[0].steps.flatMap(s => s.expect.filter(e => !e.id.startsWith(s.id + '/')).map(e => 'not prefixed: ' + e.id))];`);
        expect(r).toEqual([]);
    });

    it('a check without parts is one step; a main chapter gets a number and the given start', async () => {
        const r = await run(`
            const p = P.portCheck("import { check } from './lib.mjs';\\ncheck('a', true);\\ncheck('b', false, 'why');\\n", { file: 'check-plain.mjs', chapter: '2', first: 200, from: 'checkpoint-1' });
            return { steps: p.steps, head: /id: 2, title/.test(p.module), from: p.module.includes("from: 'checkpoint-1'") };`);
        expect(r).toEqual({ steps: [{ id: '2.200', title: 'plain', slugs: ['a', 'b'] }], head: true, from: true });
    });

    it('merges coverage entries into an existing file without overwriting a key', async () => {
        const r = await run(`return P.mergeCoverage(JSON.stringify({ 'x:a': 'step:2.1/a' }), { 'x:a': 'step:2.9/z', 'x:b': 'step:2.9/b' });`);
        expect(JSON.parse(r.json)).toEqual({ 'x:a': 'step:2.1/a', 'x:b': 'step:2.9/b' });
        expect(r.added).toEqual(['x:b']);
        expect(r.kept).toEqual(['x:a']);
    });

    it('reads its arguments', async () => {
        const r = await run(`
            const ok = P.parseArgs(['check-x.mjs', '--chapter', 'S-cpm', '--first', '3', '--coverage', 'c.json']);
            const errors = [[], ['check-x.mjs', '--chapter', 'cpm'], ['check-x.mjs', '--chapter', '4', '--first', '0']].map(a => { try { P.parseArgs(a); return ''; } catch (e) { return e.message; } });
            return { ok, errors };`);
        expect(r.ok).toEqual({ check: 'check-x.mjs', chapter: 'S-cpm', first: 3, from: 'contoso', out: undefined, coverage: 'c.json' });
        expect(r.errors[0]).toMatch(/usage/);
        expect(r.errors[1]).toMatch(/a chapter number or S-<name>/);
        expect(r.errors[2]).toMatch(/whole number/);
    });
});
