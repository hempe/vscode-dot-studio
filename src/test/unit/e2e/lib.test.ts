/**
 * src/test/e2e/lib.mjs: the checks' helpers, split into the modules of src/test/e2e/lib/ behind lib.mjs. Importing lib.mjs starts
 * nothing (the watchdog starts with launch() or part(), or startWatchdog); every helper of a module is reachable through lib.mjs.
 * The modules are ESM and need playwright-core, which only src/test/e2e installs: each case runs in a node child process on a copy of
 * the helpers with a stand-in playwright-core that records the watchdog's instrumentation listener.
 */
import { spawn } from 'child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const e2e = resolve(__dirname, '../../e2e');
const exportsOf = (text: string) => [...text.matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);

/** A copy of lib.mjs, lib/ and the modules they import (files, frameworks, browserStandIn) with a playwright-core whose _electron records instrumentation listeners */
function copy(): string {
    const dir = mkdtempSync(join(tmpdir(), 'e2e-lib-'));
    for (const name of ['lib.mjs', 'files.mjs', 'frameworks.mjs', 'browserStandIn.mjs', 'keys.mjs']) cpSync(join(e2e, name), join(dir, name));
    cpSync(join(e2e, 'lib'), join(dir, 'lib'), { recursive: true });
    const fake = join(dir, 'node_modules', 'playwright-core');
    mkdirSync(fake, { recursive: true });
    writeFileSync(join(fake, 'package.json'), JSON.stringify({ name: 'playwright-core', type: 'module', exports: './index.js' }));
    writeFileSync(join(fake, 'index.js'), 'globalThis.listeners = [];\nexport const _electron = { _instrumentation: { addListener: l => globalThis.listeners.push(l) }, launch: async () => { throw new Error(\'no VS Code here\'); } };\n');
    return dir;
}

interface Run { result: any; messages: any[]; code: number | null }

/** Runs `body` (an async function body with `L` = lib.mjs, `state()` = listeners, message listeners and intervals started) in node with an IPC
 *  channel, as run-check.mjs starts a check; `send` is sent to it once it printed its result */
function run(body: string, send?: object): Promise<Run> {
    const dir = copy();
    const script = `let intervals = 0;
const setInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => { intervals++; return setInterval(...args); };
const state = () => ({ instrumentation: globalThis.listeners?.length ?? 0, message: process.listenerCount('message'), intervals });
const libUrl = ${JSON.stringify(pathToFileURL(join(dir, 'lib.mjs')).href)};
const L = await import(libUrl);
const result = await (async () => { ${body} })();
process.stdout.write('RESULT ' + JSON.stringify(result) + '\\n');
${send ? 'setTimeout(() => {}, 60000);' : 'process.exit(0);'}`;
    return new Promise((ok, fail) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, PW_SHOTS: dir } });
        let stdout = '';
        let stderr = '';
        const messages: any[] = [];
        child.on('message', message => messages.push(message));
        child.stderr!.on('data', d => { stderr += d; });
        child.stdout!.on('data', d => {
            stdout += d;
            if (send && stdout.includes('RESULT ') && stdout.slice(stdout.indexOf('RESULT ')).includes('\n')) child.send(send);
        });
        child.on('exit', code => {
            try { ok({ result: JSON.parse(stdout.split('\n').find(line => line.startsWith('RESULT '))!.slice('RESULT '.length)), messages, code }); } catch { fail(new Error(stderr || stdout)); }
        });
    });
}

describe('e2e lib.mjs', () => {
    it('importing it starts no watchdog: no instrumentation listener, no budget answer, no interval', async () => {
        const { result } = await run('return state();');
        expect(result).toEqual({ instrumentation: 0, message: 0, intervals: 0 });
    });

    it('startWatchdog starts the hang watchdog and the budget answer once', async () => {
        const { result } = await run('L.startWatchdog(); L.startWatchdog(); return state();');
        expect(result).toEqual({ instrumentation: 1, message: 1, intervals: 1 });
    });

    it('without a hang limit (the chain) only the budget answer starts', async () => {
        const { result } = await run('L.startWatchdog({ hangSeconds: 0 }); return state();');
        expect(result).toEqual({ instrumentation: 0, message: 1, intervals: 0 });
    });

    it('part() starts it, and run-check.mjs\'s budget message is answered (then the check ends)', async () => {
        const { result, messages, code } = await run(`
            let inside;
            void L.part('the waiting part', async () => { inside = state(); await new Promise(() => {}); });
            return inside;`, { type: 'budget', minutes: 3 });
        expect(result).toEqual({ instrumentation: 1, message: 1, intervals: 1 });
        expect(messages).toEqual([{ type: 'budget-taken' }]);
        expect(code).toBe(1);
    });

    it('a hung call is placed at the line of the check or of a helper module', async () => {
        const { result } = await run(`const { callSite } = await import(new URL('./lib/watchdog.mjs', libUrl));
            const site = file => callSite([{ file: '/r/node_modules/playwright-core/lib/client/page.js', line: 1 }, { file, line: 7 }]);
            return [site('/r/src/test/e2e/lib/tree.mjs'), site('C:\\\\r\\\\src\\\\test\\\\e2e\\\\lib\\\\menus.mjs'), site('/r/src/test/e2e/check-drag-drop.mjs'),
                site('/r/src/test/e2e/lib-refactor.mjs'), site('/r/src/test/e2e/chain/runner/session.mjs')];`);
        expect(result).toEqual(['tree.mjs:7', 'menus.mjs:7', 'check-drag-drop.mjs:7', 'lib-refactor.mjs:7', '?']);
    });

    it('re-exports every helper of its modules', () => {
        const lib = readFileSync(join(e2e, 'lib.mjs'), 'utf8');
        const reexported = new Map<string, string[]>();
        for (const m of lib.matchAll(/export\s*\{([^}]*)\}\s*from\s*'\.\/lib\/([^']+)'/g)) reexported.set(m[2], m[1].split(',').map(n => n.trim()).filter(Boolean));
        // internals of the modules: the watchdog's state and call site, the profile template (launch.mjs, profileTemplate.mjs), an
        // error's first line, the real home (home.mjs; a check takes only extensionsHome from it)
        const internal = new Set(['state', 'callSite', 'template', 'firstLine', 'realHome', 'keychainPlan', 'provideKeychain',
            'CLEAN_MARKER', 'templateReady', 'stripState', 'saveTemplate']);
        const missing = readdirSync(join(e2e, 'lib')).filter(name => name.endsWith('.mjs')).flatMap(name =>
            exportsOf(readFileSync(join(e2e, 'lib', name), 'utf8')).filter(n => !internal.has(n) && !(reexported.get(name) ?? []).includes(n)).map(n => `${name}: ${n}`));
        expect(missing).toEqual([]);
        expect(lib).not.toMatch(/^(?!export|\/\/|\s*$).+/m); // nothing but re-exports and comments
    });
});
