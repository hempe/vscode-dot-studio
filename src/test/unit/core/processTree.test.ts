// Cancel ends a process with everything it started (#43: Cancel in the Testing view during a build left the tools of the build running)
import { afterEach, describe, expect, it, vi } from "vitest";

import * as childProcess from 'child_process';
import { execFileInTree, killProcessTree } from '../../../core/processTree';

const alive = (pid: number) => {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
};

async function until(condition: () => boolean, ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end;) {
        if (condition()) {
            return true;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    return condition();
}

(process.platform === 'win32' ? describe.skip : describe)('execFileInTree', () => {
    it('ends the process and the processes it started when the signal aborts', async () => {
        const cancel = new AbortController();
        let output = '';
        // A shell that starts a sleep (a tool of the build) and waits for it, as dotnet build waits for an Exec task
        const child = execFileInTree('sh', ['-c', 'sleep 30 & echo $!; wait'], {}, cancel.signal, () => { /* ended */ });
        child.stdout?.on('data', chunk => { output += String(chunk); });
        expect(await until(() => /^\d+\s*$/.test(output), 5000)).toBe(true);
        const sleep = Number(output.trim());
        expect(alive(sleep)).toBe(true);

        cancel.abort();

        expect(await until(() => !alive(child.pid!), 5000)).toBe(true);
        expect(await until(() => !alive(sleep), 5000)).toBe(true);
    });

    it('ends what the process started also after the process itself exited (a tool that still holds its output)', async () => {
        const cancel = new AbortController();
        let output = '';
        let error: Error | null | undefined;
        // The shell exits at once; the sleep it started keeps the output pipes open, so 'close' has not come yet
        const child = execFileInTree('sh', ['-c', 'sleep 30 & echo $!'], {}, cancel.signal, result => { error = result; });
        child.stdout?.on('data', chunk => { output += String(chunk); });
        expect(await until(() => /^\d+\s*$/.test(output) && child.exitCode !== null, 5000)).toBe(true);
        const sleep = Number(output.trim());
        expect(alive(sleep)).toBe(true);

        cancel.abort();

        expect(await until(() => !alive(sleep), 5000)).toBe(true);
        expect(await until(() => error !== undefined, 5000)).toBe(true);
        expect(error?.message).toContain('cancelled');
    });

    it('reports the end to the callback, with an error when it was cancelled', async () => {
        const cancel = new AbortController();
        const ended = new Promise<Error | null>(resolve => execFileInTree('sh', ['-c', 'sleep 30'], {}, cancel.signal, error => resolve(error)));
        setTimeout(() => cancel.abort(), 200);
        expect(await ended).not.toBeNull();
        expect(await new Promise<Error | null>(resolve => execFileInTree('sh', ['-c', 'echo done'], {}, undefined, error => resolve(error)))).toBeNull();
    });
});

describe('killProcessTree', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('on Windows ends the tree with taskkill', () => {
        const execFile = vi.fn();
        killProcessTree(4242, 'win32', execFile as unknown as typeof childProcess.execFile);
        expect(execFile).toHaveBeenCalledWith('taskkill', ['/pid', '4242', '/T', '/F'], expect.any(Function));
    });

    it('elsewhere signals the process group', () => {
        const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
        killProcessTree(4242, 'linux');
        expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM');
    });

    it('after the process itself exited, signals only its group (its pid may be another process by now)', () => {
        const kill = vi.spyOn(process, 'kill').mockImplementation(() => { throw new Error('ESRCH'); });
        killProcessTree(4242, 'linux', childProcess.execFile, true);
        expect(kill.mock.calls).toEqual([[-4242, 'SIGTERM']]);
    });
});
