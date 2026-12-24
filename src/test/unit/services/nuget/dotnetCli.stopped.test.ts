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

    it('rejects a command that fails, with its output', async () => {
        const failed = await execFileStoppable(node, ['-e', 'console.log("error: no"); process.exit(3)'], { encoding: 'utf8' }).catch(error => error);
        expect(failed).toMatchObject({ code: 3, stdout: 'error: no\n' });
    });
});
