/**
 * src/test/e2e/files.mjs: waitForFileContent, the wait of the Playwright checks for files that are generated or saved (Windows writes
 * them empty first and locks them while writing). The module is ESM, so each case runs in a node child process.
 */
import { execFile } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/files.mjs')).href;

/** Runs `body` (an async function body with `m` = the module, `dir` = a fresh folder) in node and returns what it returns, as JSON */
function run(body: string): Promise<any> {
    const dir = mkdtempSync(join(tmpdir(), 'files-mjs-'));
    const script = `import * as m from ${JSON.stringify(moduleUrl)};
import * as fs from 'node:fs'; import { join } from 'node:path';
const dir = ${JSON.stringify(dir)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], (error, stdout, stderr) =>
        error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

describe('e2e files.mjs', () => {
    it('waits for a file that is created empty first and written later (Windows)', async () => {
        const result = await run(`
            const f = join(dir, 'a.xml');
            setTimeout(() => fs.writeFileSync(f, ''), 100);
            setTimeout(() => fs.writeFileSync(f, '<root>\\n</root>'), 600);
            const started = Date.now();
            const r = await m.waitForFileContent(f, '</root>', { seconds: 5, interval: 50 });
            return { ...r, waited: Date.now() - started };`);
        expect(result.ok).toBe(true);
        expect(result.text).toBe('<root>\n</root>');
        expect(result.waited).toBeGreaterThanOrEqual(500);
    });

    it('takes a RegExp or a function of the text', async () => {
        const result = await run(`
            const f = join(dir, 'b.cs'); fs.writeFileSync(f, 'namespace Shop.Web;');
            return [(await m.waitForFileContent(f, /^namespace Shop\\.Web;/m, { seconds: 1 })).ok,
                    (await m.waitForFileContent(f, t => t.endsWith(';'), { seconds: 1 })).ok,
                    (await m.waitForFileContent(f, /^namespace Other/m, { seconds: 0.3, interval: 50 })).ok];`);
        expect(result).toEqual([true, true, false]);
    });

    it('without an expectation waits for any content', async () => {
        const result = await run(`
            const f = join(dir, 'c.txt'); fs.writeFileSync(f, '');
            const empty = await m.waitForFileContent(f, undefined, { seconds: 0.3, interval: 50 });
            fs.writeFileSync(f, 'x');
            return [empty.ok, (await m.waitForFileContent(f, undefined, { seconds: 1 })).ok];`);
        expect(result).toEqual([false, true]);
    });

    it('gives up after the timeout with the last text read, also when the file never comes', async () => {
        const result = await run(`
            const f = join(dir, 'd.txt'); fs.writeFileSync(f, 'old');
            const started = Date.now();
            const stale = await m.waitForFileContent(f, 'new', { seconds: 0.4, interval: 50 });
            const missing = await m.waitForFileContent(join(dir, 'none'), 'x', { seconds: 0.2, interval: 50 });
            return { stale, missing, waited: Date.now() - started };`);
        expect(result.stale).toEqual({ ok: false, text: 'old' });
        expect(result.missing).toEqual({ ok: false, text: '' });
        expect(result.waited).toBeGreaterThanOrEqual(550);
    });

    it('treats EBUSY and EPERM as "still being written" and throws other errors', async () => {
        const result = await run(`
            const failing = code => () => { const e = new Error(code); e.code = code; throw e; };
            let calls = 0;
            const busyThenDone = () => { if (++calls < 3) failing(calls === 1 ? 'EBUSY' : 'EPERM')(); return 'done'; };
            const r = await m.waitForFileContent('x', 'done', { seconds: 2, interval: 20, read: busyThenDone });
            let thrown = '';
            try { m.readText('x', failing('EISDIR')); } catch (e) { thrown = e.code; }
            return { r, calls, thrown, enoent: m.readText(join(dir, 'none')) };`);
        expect(result.r).toEqual({ ok: true, text: 'done' });
        expect(result.calls).toBe(3);
        expect(result.thrown).toBe('EISDIR');
        expect(result.enoent).toBe('');
    });

    it('waitForJsonFile waits until the JSON parses (and the condition holds)', async () => {
        const result = await run(`
            const f = join(dir, 'e.json');
            fs.writeFileSync(f, '{"a":');
            setTimeout(() => fs.writeFileSync(f, '{"a": 1}'), 300);
            setTimeout(() => fs.writeFileSync(f, '{"a": 2}'), 600);
            return await m.waitForJsonFile(f, j => j.a === 2, { seconds: 5, interval: 50 });`);
        expect(result.ok).toBe(true);
        expect(result.json).toEqual({ a: 2 });
    });

    it('writeFileWhenFree retries a write the file refuses (EBUSY while another process has it open) until it goes through', async () => {
        const result = await run(`
            const f = join(dir, 'App.csproj');
            let calls = 0;
            const write = (file, text) => { calls++; if (calls < 3) { const e = new Error('busy'); e.code = 'EBUSY'; throw e; } fs.writeFileSync(file, text); };
            await m.writeFileWhenFree(f, '<Project />', { seconds: 5, interval: 10, write });
            return { calls, text: fs.readFileSync(f, 'utf8') };`);
        expect(result).toEqual({ calls: 3, text: '<Project />' });
    });

    it('writeFileWhenFree throws other errors at once, and EBUSY after its deadline', async () => {
        const result = await run(`
            const fail = code => () => { const e = new Error(code); e.code = code; throw e; };
            const other = await m.writeFileWhenFree(join(dir, 'x'), '', { write: fail('EACCES') }).then(() => 'ok', e => e.code);
            const busy = await m.writeFileWhenFree(join(dir, 'y'), '', { seconds: 0.2, interval: 20, write: fail('EBUSY') }).then(() => 'ok', e => e.code);
            return { other, busy };`);
        expect(result).toEqual({ other: 'EACCES', busy: 'EBUSY' });
    });
});
