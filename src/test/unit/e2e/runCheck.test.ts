/**
 * src/test/e2e/run-check.mjs: past its time budget a check is killed with everything of its run, also processes that have left its
 * process tree (Aspire's DCP, started detached, and the services it started kept running after a budget kill on Linux).
 * A fake check starts grandchildren through a process that ends at once (so they are no longer below the check), detached:
 * - one that only inherits the run's environment (Linux: found by SHINOBI_CHECK_RUN in /proc/<pid>/environ),
 * - one with a cleared environment whose command line and working folder are in the work folder the check announced (Windows' way),
 * then waits until a tiny budget (PW_BUDGET) ends it. A process outside the run whose command line names a folder that only starts
 * like the work folder keeps running.
 */
import { ChildProcess, execFile, spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

const runCheck = resolve(__dirname, '../../e2e/run-check.mjs');
const linux = process.platform === 'linux';
const keepAlive = 'setInterval(() => {}, 1000)';

const alive = (pid: number) => {
    try {
        process.kill(pid, 0);
    } catch {
        return false;
    }
    if (!linux) return true;
    try {
        return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    } catch {
        return false;
    }
};

async function gone(pid: number, ms = 5000): Promise<boolean> {
    for (const deadline = Date.now() + ms; Date.now() < deadline; await new Promise(r => setTimeout(r, 100))) {
        if (!alive(pid)) return true;
    }
    return !alive(pid);
}

describe('e2e run-check.mjs: the budget kill', () => {
    const started: number[] = [];
    let outsider: ChildProcess | undefined;
    afterAll(() => {
        for (const pid of started) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        outsider?.kill('SIGKILL');
    });

    it('ends the processes of the run that left the check\'s tree', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-check-test-'));
        const work = join(dir, 'work');
        mkdirSync(work);
        const pids = { env: join(dir, 'env.pid'), folder: join(dir, 'folder.pid') };
        // the middle process: starts a detached grandchild and ends (args: pid file, cwd, clear env?, extra arguments)
        const middle = join(dir, 'middle.mjs');
        writeFileSync(middle, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [pidFile, cwd, clear, ...args] = process.argv.slice(2);
const env = clear === 'clear' ? (process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}) : process.env;
const g = spawn(process.execPath, ['-e', ${JSON.stringify(keepAlive)}, ...args], { detached: true, stdio: 'ignore', cwd, env });
g.unref();
writeFileSync(pidFile, String(g.pid));
`);
        const check = join(dir, 'check-fake.mjs');
        writeFileSync(check, `import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
process.send?.({ type: 'work-folder', path: ${JSON.stringify(work)} });
execFileSync(process.execPath, [${JSON.stringify(middle)}, ${JSON.stringify(pids.env)}, ${JSON.stringify(dir)}, 'keep']);
execFileSync(process.execPath, [${JSON.stringify(middle)}, ${JSON.stringify(pids.folder)}, ${JSON.stringify(work)}, 'clear', ${JSON.stringify(join(work, 'service'))}]);
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
console.log('started ' + [${JSON.stringify(pids.env)}, ${JSON.stringify(pids.folder)}].map(f => Number(readFileSync(f, 'utf8'))).map(p => p + (alive(p) ? ' alive' : ' gone')).join(', '));
setInterval(() => {}, 1000);
`);
        // not of the run: names a folder whose name only starts like the work folder
        mkdirSync(`${work}-other`);
        outsider = spawn(process.execPath, ['-e', keepAlive, join(`${work}-other`, 'service')], { stdio: 'ignore' });

        const result = await new Promise<{ code: number | null; stdout: string }>(ok => {
            const p = execFile(process.execPath, [runCheck, check], { env: { ...process.env, PW_BUDGET: '0.02' }, timeout: 60000 },
                (_error, stdout) => ok({ code: p.exitCode, stdout }));
        });
        for (const file of Object.values(pids)) if (existsSync(file)) started.push(Number(readFileSync(file, 'utf8')));
        const [envPid, folderPid] = Object.values(pids).map(file => Number(readFileSync(file, 'utf8')));

        expect(result.stdout).toMatch(/started \d+ alive, \d+ alive/);
        expect(result.stdout).toContain('BUDGET EXCEEDED');
        expect(result.code).toBe(1);
        expect(await gone(folderPid)).toBe(true);
        if (linux) expect(await gone(envPid)).toBe(true);
        expect(alive(outsider.pid!)).toBe(true);
    }, 60000);
});
