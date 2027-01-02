/**
 * The chain's writeFiles (src/test/e2e/chain/helpers/p7.mjs) writes files into the workspace the C# server and MSBuild read. On Windows a
 * file another process has open refuses the write (EBUSY: S-netfx.3 on Legacy.App.csproj while the C# server's BuildHost reloaded it), so
 * writeFiles writes each file again until it goes through, and every step awaits it (a call not awaited would run on past a failure).
 */
import { describe, expect, it } from 'vitest';

import { execFile } from 'child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join, relative, resolve } from 'path';
import { pathToFileURL } from 'url';

const chain = resolve(__dirname, '../../e2e/chain');
const moduleUrl = pathToFileURL(join(chain, 'helpers/p7.mjs')).href;

/** Runs `body` (an async function body with `m` = p7.mjs, `dir` = a fresh folder, `ctx` = { at }) in node; what it returns, as JSON */
function run(body: string): Promise<any> {
    const dir = mkdtempSync(join(tmpdir(), 'p7-mjs-'));
    const script = `import * as m from ${JSON.stringify(moduleUrl)};
import * as fs from 'node:fs'; import { join } from 'node:path';
const dir = ${JSON.stringify(dir)};
const ctx = { at: p => join(dir, p) };
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], (error, stdout, stderr) =>
        error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

/** The chain's .mjs files below `folder` */
function chainFiles(folder: string): string[] {
    return readdirSync(folder).flatMap(name => {
        const full = join(folder, name);
        if (statSync(full).isDirectory()) return chainFiles(full);
        return name.endsWith('.mjs') ? [full] : [];
    });
}

describe('chain writeFiles', () => {
    it('writes every file again while it is busy (EBUSY, EPERM) until it goes through, folders made', async () => {
        const result = await run(`
            const calls = {};
            const write = (file, text) => {
                calls[file] = (calls[file] ?? 0) + 1;
                if (calls[file] < 3) { const e = new Error('busy'); e.code = calls[file] === 1 ? 'EBUSY' : 'EPERM'; throw e; }
                fs.writeFileSync(file, text);
            };
            await m.writeFiles(ctx, { 'App/App.csproj': '<Project />', 'App/Program.cs': 'class P {}' }, { seconds: 5, interval: 10, write });
            return { calls: Object.values(calls), project: fs.readFileSync(ctx.at('App/App.csproj'), 'utf8'), code: fs.readFileSync(ctx.at('App/Program.cs'), 'utf8') };`);
        expect(result).toEqual({ calls: [3, 3], project: '<Project />', code: 'class P {}' });
    });

    it('throws another error at once, and the busy error after its deadline', async () => {
        const result = await run(`
            const fail = code => () => { const e = new Error(code); e.code = code; throw e; };
            const other = await m.writeFiles(ctx, { 'a.txt': '' }, { write: fail('EACCES') }).then(() => 'ok', e => e.code);
            const busy = await m.writeFiles(ctx, { 'b.txt': '' }, { seconds: 0.2, interval: 20, write: fail('EBUSY') }).then(() => 'ok', e => e.code);
            return { other, busy };`);
        expect(result).toEqual({ other: 'EACCES', busy: 'EBUSY' });
    });

    it('is awaited by every step that calls it', () => {
        const unawaited = chainFiles(chain).flatMap(file => readFileSync(file, 'utf8').split('\n')
            .map((line, i) => ({ line, at: `${relative(chain, file)}:${i + 1}` }))
            .filter(({ line }) => /(^|[^\w.])writeFiles\(/.test(line) && !/await writeFiles\(|function writeFiles\(/.test(line))
            .map(({ at }) => at));
        expect(unawaited).toEqual([]);
    });
});
