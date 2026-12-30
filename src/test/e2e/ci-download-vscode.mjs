// Downloads VS Code (stable, the build for this OS) for the Playwright checks in CI and prints its executable for CODE_EXECUTABLE.
//   node ci-download-vscode.mjs
// VSCODE_VERSION picks another build, e.g. 1.106.0, the oldest the extension supports (package.json engines; docs claims audit 2026-12-24)
// The download runs in a child process that is stopped after a few minutes and started again (three times at most): a download from
// update.code.visualstudio.com sometimes stalls for good after an aborted request, and the job then ran into its 30-minute limit.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';

if (process.argv[2] === '--once') {
    console.log(await downloadAndUnzipVSCode({ version: process.env.VSCODE_VERSION || 'stable', timeout: 60000 }));
} else {
    let executable;
    for (let attempt = 1; attempt <= 3 && !executable; attempt++) {
        const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--once'], { encoding: 'utf8', timeout: 5 * 60_000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'inherit'] });
        const last = run.stdout?.trim().split('\n').pop();
        if (run.status === 0 && last) executable = last;
        else console.error(`Downloading VS Code failed (attempt ${attempt} of 3): ${run.error?.message ?? `exit ${run.status ?? run.signal}`}`);
    }
    if (!executable) process.exit(1);
    console.log(executable);
}
