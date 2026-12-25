// A command stopped at its time limit is a failure, also when it exits with 0 (dotnet restore cancels cleanly on SIGTERM): the restore of an
// install on a feed that never answered was reported as "Successfully restored" (1.9 offline probe, check-offline-feeds.mjs part install)
import { execFileStoppable } from '../../../../services/nuget/dotnetCli';

const node = process.execPath;

describe('execFileStoppable', () => {
    it('resolves with the output of a command that ends by itself', async () => {
        await expect(execFileStoppable(node, ['-e', 'process.stdout.write("ok")'], { encoding: 'utf8', timeout: 10000 })).resolves.toEqual({ stdout: 'ok', stderr: '' });
    });

    it('rejects a command stopped at its timeout that exits with 0, saying it was stopped', async () => {
        const script = 'process.on("SIGTERM", () => process.stdout.write("cancelled", () => process.exit(0))); setTimeout(() => {}, 30000);';
        const failed = await execFileStoppable(node, ['-e', script], { encoding: 'utf8', timeout: 500 }).catch(error => error);
        expect(failed).toMatchObject({ killed: true });
        expect(failed.message).toContain('stopped after 500 ms');
        expect(failed.cmd).toContain(node);
    });

    // #219: on Windows the kill ends every process at once (no SIGTERM handler runs) and it exits with an error, as a process without a
    // handler does here
    it('rejects a command stopped at its timeout that dies of the kill, saying it was stopped', async () => {
        const failed = await execFileStoppable(node, ['-e', 'setTimeout(() => {}, 30000)'], { encoding: 'utf8', timeout: 500 }).catch(error => error);
        expect(failed).toMatchObject({ killed: true });
        expect(failed.message).toContain('stopped after 500 ms');
    });

    it('rejects a command that fails, with its output', async () => {
        const failed = await execFileStoppable(node, ['-e', 'console.log("error: no"); process.exit(3)'], { encoding: 'utf8' }).catch(error => error);
        expect(failed).toMatchObject({ code: 3, stdout: 'error: no\n' });
    });
});

// #198: Cancel of an install ends `dotnet` and the restore it started (MSBuild's nodes, NuGet's): the whole process tree
describe('execFileStoppable with a cancel', () => {
    const alive = (pid: number) => {
        try {
            process.kill(pid, 0);
            return true;
        } catch {
            return false;
        }
    };
    const waitFor = async (condition: () => boolean, ms = 10000) => {
        const deadline = Date.now() + ms;
        while (!condition() && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        return condition();
    };

    it('ends the command with what it started and rejects as cancelled, with the output so far', async () => {
        const fs = await import('fs');
        const os = await import('os');
        const path = await import('path');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cancel-'));
        const pidFile = path.join(dir, 'child.pid');
        // A command that starts a process of its own (as dotnet starts MSBuild's node) and waits, as a restore on a feed that never answers
        const script = `const c = require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
            require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); process.stdout.write("restoring"); setTimeout(() => {}, 60000);`;
        const controller = new AbortController();
        const run = execFileStoppable(node, ['-e', script], { encoding: 'utf8', timeout: 60000 }, controller.signal).catch(error => error);
        expect(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').length > 0)).toBe(true);
        const child = Number(fs.readFileSync(pidFile, 'utf8'));

        controller.abort();
        const failed = await run;

        expect(failed).toMatchObject({ cancelled: true, stdout: 'restoring' });
        expect(await waitFor(() => !alive(child))).toBe(true);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('a command that ends by itself resolves as before', async () => {
        await expect(execFileStoppable(node, ['-e', 'process.stdout.write("ok")'], { encoding: 'utf8', timeout: 10000 }, new AbortController().signal))
            .resolves.toEqual({ stdout: 'ok', stderr: '' });
    });

    it('its time limit still rejects as stopped, not as cancelled', async () => {
        const failed = await execFileStoppable(node, ['-e', 'setTimeout(() => {}, 30000)'], { encoding: 'utf8', timeout: 300 }, new AbortController().signal).catch(error => error);
        expect(failed).toMatchObject({ killed: true });
        expect(failed.cancelled).toBeUndefined();
    });

    it('a command that fails rejects with its code and output', async () => {
        const failed = await execFileStoppable(node, ['-e', 'console.log("error: no"); process.exit(3)'], { encoding: 'utf8' }, new AbortController().signal).catch(error => error);
        expect(failed).toMatchObject({ code: 3, stdout: 'error: no\n' });
    });
});
