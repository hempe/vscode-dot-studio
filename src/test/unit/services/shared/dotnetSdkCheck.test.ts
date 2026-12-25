const env = {
    /** What each `dotnet <args>` answers: an error code (ENOENT, an exit code) and its output */
    results: {} as Record<string, { code?: string | number; stdout?: string; stderr?: string }>,
    calls: [] as Array<{ args: string[]; cwd: string }>,
    warnings: [] as Array<{ message: string; buttons: string[] }>,
    answer: undefined as string | undefined,
    opened: [] as string[],
    shownDocuments: [] as string[],
    modal: [] as boolean[],
};

vi.mock('child_process', () => ({
    execFile: (_file: string, args: string[], options: { cwd: string }, callback: (error: unknown, stdout: string, stderr: string) => void) => {
        env.calls.push({ args, cwd: options.cwd });
        const result = env.results[args.join(' ')] ?? { stdout: '10.0.116\n' };
        const error = result.code === undefined ? null : Object.assign(new Error('failed'), { code: result.code });
        callback(error, result.stdout ?? '', result.stderr ?? '');
    },
}));

vi.mock('vscode', () => ({
    window: {
        showWarningMessage: async (message: string, options: { modal?: boolean }, ...buttons: string[]) => { env.warnings.push({ message, buttons }); env.modal.push(!!options?.modal); return env.answer; },
        showTextDocument: async (uri: { fsPath: string }) => { env.shownDocuments.push(uri.fsPath); },
    },
    env: { openExternal: async (uri: { toString(): string }) => { env.opened.push(uri.toString()); return true; } },
    Uri: {
        parse: (value: string) => ({ toString: () => value }),
        file: (fsPath: string) => ({ fsPath }),
    },
}), { virtual: true });

import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkDotnetSdk, resetSdkCheck, sdkMissingBeforeStart, SdkDebugConfigurationProvider } from '../../../../services/shared/dotnetSdkCheck';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0)); // deliberate: drains the promise chain of fully mocked calls (no timer, no I/O)

const GLOBAL_JSON = 'A compatible .NET SDK was not found.\n\nRequested SDK version: 9.0.999\nglobal.json file: /work/Contoso/global.json\n';

describe('checkDotnetSdk', () => {
    beforeEach(() => {
        Object.assign(env, { results: {}, calls: [], warnings: [], answer: undefined, opened: [], shownDocuments: [], modal: [] });
        resetSdkCheck();
    });

    it('says nothing when an SDK answers in the folder', async () => {
        expect(await checkDotnetSdk('/work/Contoso')).toBeUndefined();
        await flush();
        expect(env.calls).toEqual([{ args: ['--version'], cwd: '/work/Contoso' }]);
        expect(env.warnings).toEqual([]);
    });

    it('says the SDK was not found when dotnet is not in PATH, and Download opens the download page', async () => {
        env.results['--version'] = { code: 'ENOENT' };
        env.answer = 'Download .NET SDK';
        expect(await checkDotnetSdk('/work/Contoso')).toEqual({ kind: 'missing' });
        await flush();
        expect(env.warnings).toEqual([{
            message: 'The .NET SDK was not found. Building, running and debugging the solution need it: install it, then restart VS Code.',
            buttons: ['Download .NET SDK'],
        }]);
        expect(env.opened).toEqual(['https://dotnet.microsoft.com/download']);
    });

    it('names the version global.json asks for and the installed ones; Download opens that release\'s page', async () => {
        env.results['--version'] = { code: 155, stderr: GLOBAL_JSON };
        env.results['--list-sdks'] = { stdout: '8.0.134 [/usr/share/dotnet/sdk]\n10.0.116 [/usr/share/dotnet/sdk]\n' };
        env.answer = 'Download .NET SDK 9.0.999';
        await checkDotnetSdk('/work/Contoso');
        await flush();
        expect(env.warnings).toEqual([{
            message: 'global.json asks for the .NET SDK 9.0.999, which is not installed (installed: 8.0.134, 10.0.116). Install it, or change the version in global.json.',
            buttons: ['Download .NET SDK 9.0.999', 'Open global.json'],
        }]);
        expect(env.opened).toEqual(['https://dotnet.microsoft.com/download/dotnet/9.0']);
    });

    it('Open global.json opens the file dotnet named', async () => {
        env.results['--version'] = { code: 155, stderr: GLOBAL_JSON };
        env.results['--list-sdks'] = { code: 1 };
        env.answer = 'Open global.json';
        await checkDotnetSdk('/work/Contoso/src');
        await flush();
        expect(env.warnings[0].message).toBe('global.json asks for the .NET SDK 9.0.999, which is not installed. Install it, or change the version in global.json.');
        expect(env.shownDocuments).toEqual(['/work/Contoso/global.json']);
    });

    it('says a problem once per window, also when the solution loads again', async () => {
        env.results['--version'] = { code: 'ENOENT' };
        await checkDotnetSdk('/work/Contoso');
        await checkDotnetSdk('/work/Contoso');
        await flush();
        expect(env.warnings).toHaveLength(1);
    });

    it('says nothing when dotnet fails for another reason (a timeout)', async () => {
        env.results['--version'] = { code: 'ETIMEDOUT' };
        expect(await checkDotnetSdk('/work/Contoso')).toBeUndefined();
        await flush();
        expect(env.warnings).toEqual([]);
    });
});

describe('F5 without a usable SDK', () => {
    beforeEach(() => {
        Object.assign(env, { results: {}, calls: [], warnings: [], answer: undefined, opened: [], shownDocuments: [], modal: [] });
        resetSdkCheck();
    });

    it('runs nothing and starts when the SDK was fine', async () => {
        await checkDotnetSdk('/work/Contoso');
        env.calls = [];
        const config = { type: 'coreclr', request: 'launch', name: 'Startup' };
        expect(await new SdkDebugConfigurationProvider().resolveDebugConfiguration(undefined, config as any)).toBe(config);
        expect(env.calls).toEqual([]);
    });

    it('is not started while the SDK is still missing, and says it again', async () => {
        env.results['--version'] = { code: 'ENOENT' };
        await checkDotnetSdk('/work/Contoso');
        await flush();
        const config = { type: 'coreclr', request: 'launch', name: 'Startup' };
        expect(await new SdkDebugConfigurationProvider().resolveDebugConfiguration(undefined, config as any)).toBeUndefined();
        await flush();
        expect(env.warnings.map(w => w.message)).toEqual([
            'The .NET SDK was not found. Building, running and debugging the solution need it: install it, then restart VS Code.',
            'The .NET SDK was not found. Building, running and debugging the solution need it: install it, then restart VS Code.',
        ]);
        expect(env.modal).toEqual([false, true]);
    });

    it('starts again once the problem is gone (global.json changed), and checks nothing after that', async () => {
        env.results['--version'] = { code: 155, stderr: GLOBAL_JSON };
        await checkDotnetSdk('/work/Contoso');
        delete env.results['--version'];
        expect(await sdkMissingBeforeStart()).toBe(false);
        env.calls = [];
        expect(await sdkMissingBeforeStart()).toBe(false);
        expect(env.calls).toEqual([]);
    });

    it('leaves an attach alone', async () => {
        env.results['--version'] = { code: 'ENOENT' };
        await checkDotnetSdk('/work/Contoso');
        const config = { type: 'coreclr', request: 'attach', name: 'Attach' };
        expect(await new SdkDebugConfigurationProvider().resolveDebugConfiguration(undefined, config as any)).toBe(config);
    });
});
