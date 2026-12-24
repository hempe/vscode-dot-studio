// The extension's `dotnet` gets the extension host's HOME (and USERPROFILE) unchanged: NuGet finds the user's NuGet.Config, package
// cache and its own state below it, and with no home folder it writes .local/share/NuGet/Migrations into the working folder instead
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { execDotnet } from '../../../../services/nuget/dotnetCli';

vi.mock('child_process', () => ({
    execFile: vi.fn((_file: string, _args: string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(null, { stdout: '', stderr: '' });
    }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { execFile } = require('child_process') as { execFile: Mock };

/** The environment the child gets: the options' env, or (none given) the extension host's own */
const childEnv = (): NodeJS.ProcessEnv => (execFile.mock.calls[execFile.mock.calls.length - 1][2] as { env?: NodeJS.ProcessEnv }).env ?? process.env;

describe('execDotnet keeps the home folder', () => {
    beforeEach(() => execFile.mockClear());

    it('without an env of its own the child gets the extension host\'s HOME', async () => {
        await execDotnet(['--version']);
        expect(execFile).toHaveBeenCalledTimes(1);
        expect(childEnv().HOME).toBeDefined();
        expect(childEnv().HOME).toBe(process.env.HOME);
        expect(childEnv().USERPROFILE).toBe(process.env.USERPROFILE);
    });

    it('with a cwd and timeout the child still gets the extension host\'s HOME', async () => {
        await execDotnet(['list', 'package'], { cwd: __dirname, timeout: 1000 });
        expect(childEnv().HOME).toBe(process.env.HOME);
    });

    it('an env given keeps HOME as the caller wrote it', async () => {
        await execDotnet(['--version'], { env: { ...process.env, DOTNET_CLI_UI_LANGUAGE: 'en' } });
        expect(childEnv().HOME).toBe(process.env.HOME);
        expect(childEnv().DOTNET_CLI_UI_LANGUAGE).toBe('en');
    });
});

describe('the extension\'s processes keep the home folder', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = await vi.importActual<typeof import('fs')>('fs') as typeof import('fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = await vi.importActual<typeof import('path')>('path') as typeof import('path');
    const src = path.resolve(__dirname, '../../../..');

    /** Calls that start a process with an `env: {...}` that does not start from process.env (so HOME and USERPROFILE would be gone) */
    function envsWithoutProcessEnv(): string[] {
        const offenders: string[] = [];
        const walk = (dir: string) => {
            for (const name of fs.readdirSync(dir)) {
                const file = path.join(dir, name);
                if (name === 'test' || name === '__fixtures__') continue;
                if (fs.statSync(file).isDirectory()) walk(file);
                else if (/\.ts$/.test(name) && !/\.(spec|test)\.ts$/.test(name)) {
                    const text = fs.readFileSync(file, 'utf8');
                    for (const call of text.matchAll(/\b(execFile|execFileSync|execFileAsync|spawn|spawnSync|exec|execSync|execFileInTree)\s*\(/g)) {
                        const options = text.slice(call.index, call.index + 600).split(/\);\s*$/m)[0];
                        const env = /\benv:\s*\{([^}]*)\}/.exec(options);
                        if (env && !/\.\.\.process\.env\b/.test(env[1])) offenders.push(`${path.relative(src, file)}: ${env[0]}`);
                    }
                }
            }
        };
        walk(src);
        return offenders;
    }

    it('every env given to a process the extension starts spreads process.env first', () => {
        expect(envsWithoutProcessEnv()).toEqual([]);
    });
});
