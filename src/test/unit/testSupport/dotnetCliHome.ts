import { afterAll, beforeAll, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Gives the `dotnet new` tests of one file their own .NET CLI home (#29). The template engine keeps its cache in
 * `~/.templateengine/dotnetcli/<sdk>/templatecache.json` and rewrites it whenever `dotnet new` runs in another UI language
 * (`dotnet new list` with DOTNET_CLI_UI_LANGUAGE=en writes "en", the wizard's `dotnet new classlib` without it "en-US").
 * Two test files at once (Vitest workers, or two worktrees' runs) then read the cache while the other one's dotnet is
 * writing it: the JSON is cut off, `readTemplates` finds no templates and the test fails with
 * "Cannot read properties of undefined". With DOTNET_CLI_HOME in a temporary folder each file has its own cache;
 * the other variables keep the first run in that fresh home quiet and short.
 *
 * Call it at the top of the file, together with
 * `vi.mock('child_process', async () => (await import('<path>/testSupport/dotnetCliHome')).childProcessWithTestEnv());`:
 * a child process then gets the test file's `process.env` also where the caller passes none.
 */
export function ownDotnetCliHomePerFile(): void {
    const variables = ['DOTNET_CLI_HOME', 'DOTNET_NOLOGO', 'DOTNET_SKIP_FIRST_TIME_EXPERIENCE', 'DOTNET_CLI_TELEMETRY_OPTOUT',
        'DOTNET_GENERATE_ASPNET_CERTIFICATE', 'DOTNET_ADD_GLOBAL_TOOLS_TO_PATH'] as const;
    const saved: Partial<Record<string, string>> = {};
    let home = '';

    beforeAll(() => {
        for (const name of variables) saved[name] = process.env[name];
        home = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-clihome-'));
        process.env.DOTNET_CLI_HOME = home;
        process.env.DOTNET_NOLOGO = '1';
        process.env.DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1';
        process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
        process.env.DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false';
        process.env.DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = 'false';
    });

    afterAll(() => {
        for (const name of variables) {
            if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
        }
        fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    });
}

/** `child_process` whose `execFile` passes the test file's `process.env` to the child when the caller gives no `env` */
export async function childProcessWithTestEnv(): Promise<typeof import('child_process')> {
    const actual = await vi.importActual<typeof import('child_process')>('child_process');
    const execFile = (file: string, ...rest: unknown[]) => {
        const optionsAt = rest.findIndex(arg => typeof arg === 'object' && arg !== null && !Array.isArray(arg));
        if (optionsAt >= 0) {
            const options = rest[optionsAt] as { env?: NodeJS.ProcessEnv };
            rest[optionsAt] = { ...options, env: options.env ?? process.env };
        } else {
            const callbackAt = rest.findIndex(arg => typeof arg === 'function');
            rest.splice(callbackAt >= 0 ? callbackAt : rest.length, 0, { env: process.env });
        }
        return (actual.execFile as (...args: unknown[]) => unknown)(file, ...rest);
    };
    return { ...actual, execFile } as typeof import('child_process');
}
