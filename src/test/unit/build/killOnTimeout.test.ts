// A test that times out leaves no process behind (testSupport/killOnTimeout.ts, hooked into every test by vitest.setup.ts): when
// Vitest aborts the test's signal, the processes the worker started end, with their own children
import { spawn } from 'child_process';
import { descendants, killChildrenOnAbort, killChildProcesses } from '../testSupport/killOnTimeout';

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A node process that starts a second one and prints its pid; both run until they are killed */
async function parentWithChild(): Promise<{ parent: number; child: number }> {
    const script = `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });`
        + `console.log(c.pid); setInterval(() => {}, 1000);`;
    const parent = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });
    const child = await new Promise<number>(resolve => parent.stdout!.once('data', data => resolve(Number(String(data).trim()))));
    return { parent: parent.pid!, child };
}

describe('killOnTimeout', () => {
    it('finds the children and their children, not the processes beside them', () => {
        const table: Array<[number, number]> = [[10, 1], [11, 10], [12, 11], [13, 10], [20, 1], [21, 20]];
        expect(descendants(10, table).sort()).toEqual([11, 12, 13]);
        expect(descendants(99, table)).toEqual([]);
    });

    it('ends the processes the worker started and their children when the signal aborts', async () => {
        const { parent, child } = await parentWithChild();
        expect(alive(parent) && alive(child)).toBe(true);
        const controller = new AbortController();
        killChildrenOnAbort(controller.signal);
        controller.abort();
        await vi.waitFor(() => expect([alive(parent), alive(child)]).toEqual([false, false]), { timeout: 10000, interval: 50 });
    });

    it('ends nothing while the test runs (the signal is not aborted)', async () => {
        const { parent, child } = await parentWithChild();
        killChildrenOnAbort(new AbortController().signal);
        try {
            expect([alive(parent), alive(child)]).toEqual([true, true]);
        } finally {
            killChildProcesses();
        }
        await vi.waitFor(() => expect([alive(parent), alive(child)]).toEqual([false, false]), { timeout: 10000, interval: 50 });
    });
});
