// Where a check's files go: the repository, the temp folder by its long name, the folder for failure screenshots. No Playwright here.
import { mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

export const repo = resolve(import.meta.dirname, '../../../..');

/** Where screenshots of failures go (CI: a folder in the workspace, which the artifact upload takes) */
export const shotsDir = process.env.PW_SHOTS ?? '/tmp';
if (process.env.PW_SHOTS) mkdirSync(shotsDir, { recursive: true });

/**
 * The temp folder by its real name: on Windows tmpdir() can be an 8.3 short path (C:\Users\RUNNER~1), which VS Code and MSBuild spell
 * out differently; on macOS it is /var/folders/..., a link to /private/var/folders/..., which the language server and MSBuild report
 * (macOS run 51485170793: the Error List put every row in Miscellaneous Files, Razor's namespaces broke with CS0234, no test glyphs; #190)
 */
export const tempRoot = process.platform === 'linux' ? tmpdir() : realpathSync.native(tmpdir());

/** The first line of an error's message */
export const firstLine = error => String(error?.message ?? error).split('\n')[0];
