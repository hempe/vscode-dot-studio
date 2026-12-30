const env = {
    enabled: [] as string[],
    turnedOff: undefined as { id: string; known: boolean } | undefined,
    uriScheme: 'vscode',
    answer: undefined as string | undefined,
    warnings: [] as Array<{ message: string; modal: boolean; buttons: string[] }>,
    commands: [] as unknown[][],
};

vi.mock('vscode', () => ({
    extensions: { getExtension: (id: string) => env.enabled.includes(id) ? { id } : undefined },
    env: { get uriScheme() { return env.uriScheme; } },
    window: {
        showWarningMessage: async (message: string, options: { modal?: boolean }, ...buttons: string[]) => {
            env.warnings.push({ message, modal: !!options?.modal, buttons });
            return env.answer;
        },
    },
    commands: { executeCommand: async (...args: unknown[]) => { env.commands.push(args); } },
}));

const refused = { startup: false };
vi.mock('../../../../../services/debug/notStartable', () => ({ refusedAsStartup: () => refused.startup }));

vi.mock('../../../../../services/shared/csharpExtensionCheck', async () => {
    const actual = await vi.importActual<typeof import('../../../../../services/shared/csharpExtensionCheck')>('../../../../../services/shared/csharpExtensionCheck');
    return { ...actual, turnedOffCSharpExtension: () => env.turnedOff };
});

import { beforeEach, describe, expect, it, vi } from "vitest";

import { NoCSharpDebugConfigurationProvider } from '../../../../../services/debug/run/noCSharpDebugger';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0)); // deliberate: drains the promise chain of fully mocked calls (no timer, no I/O)
const startup = { type: 'coreclr', request: 'launch', name: 'Startup', program: '${workspaceFolder}/bin/App.dll', launchSettingsProfile: 'http' };

describe('NoCSharpDebugConfigurationProvider', () => {
    const provider = new NoCSharpDebugConfigurationProvider(undefined);

    beforeEach(() => {
        Object.assign(env, { enabled: [], turnedOff: undefined, uriScheme: 'vscode', answer: undefined, warnings: [], commands: [] });
        refused.startup = false;
    });

    // Windows CI without a C# extension (run 51750909277): F5 on a class library as startup project asked to install the C# extension
    it('F5 on a startup project that cannot start (a class library): left to Visual Studio\'s message, no question about the C# extension', async () => {
        refused.startup = true;
        expect(provider.resolveDebugConfiguration(undefined, startup as any)).toBe(startup);
        await flush();
        expect(env.warnings).toEqual([]);
    });

    it('leaves the start alone with a C# extension (either one) or ReSharper', () => {
        for (const id of ['ms-dotnettools.csharp', 'muhammad-sammy.csharp', 'JetBrains.resharper-code']) {
            env.enabled = [id];
            expect(provider.resolveDebugConfiguration(undefined, startup as any)).toBe(startup);
        }
        expect(env.warnings).toEqual([]);
    });

    it('F5 without one: not started, a modal names the C# extension to install, Install installs it', async () => {
        env.answer = 'Install ms-dotnettools.csharp';
        expect(provider.resolveDebugConfiguration(undefined, startup as any)).toBeUndefined();
        await flush();
        expect(env.warnings).toEqual([{
            message: 'F5 debugs with the debugger of a C# extension, and none is installed. Install ms-dotnettools.csharp? Ctrl+F5 runs the project without it.',
            modal: true,
            buttons: ['Install ms-dotnettools.csharp'],
        }]);
        expect(env.commands).toEqual([['workbench.extensions.installExtension', 'ms-dotnettools.csharp']]);
    });

    it('offers the Open VSX one outside Microsoft\'s VS Code', async () => {
        env.uriScheme = 'vscodium';
        provider.resolveDebugConfiguration(undefined, startup as any);
        await flush();
        expect(env.warnings[0].buttons).toEqual(['Install muhammad-sammy.csharp']);
    });

    it('F5 with the C# extension turned off: says so, Show opens its page (Enable is there)', async () => {
        env.turnedOff = { id: 'ms-dotnettools.csharp', known: true };
        env.answer = 'Show ms-dotnettools.csharp';
        expect(provider.resolveDebugConfiguration(undefined, startup as any)).toBeUndefined();
        await flush();
        expect(env.warnings[0].message).toBe('F5 debugs with the debugger of the C# extension: ms-dotnettools.csharp is installed but turned off. Ctrl+F5 runs the project without it.');
        expect(env.commands).toEqual([['extension.open', 'ms-dotnettools.csharp']]);
    });

    it('F5 with the C# extension installed in another profile only (or turned off in this one): says it is not turned on in this profile, Show opens its page', async () => {
        env.turnedOff = { id: 'ms-dotnettools.csharp', known: false };
        env.answer = 'Show ms-dotnettools.csharp';
        expect(provider.resolveDebugConfiguration(undefined, startup as any)).toBeUndefined();
        await flush();
        expect(env.warnings[0].message).toBe('F5 debugs with the debugger of the C# extension: ms-dotnettools.csharp is not turned on in this VS Code profile, its page installs or enables it. Ctrl+F5 runs the project without it.');
        expect(env.commands).toEqual([['extension.open', 'ms-dotnettools.csharp']]);
    });

    it('Ctrl+F5 without one runs the program without a debugger', () => {
        expect(provider.resolveDebugConfiguration(undefined, { ...startup, noDebug: true } as any))
            .toEqual({ ...startup, noDebug: true, type: 'dotnet-run' });
        expect(env.warnings).toEqual([]);
    });

    it('leaves an attach alone', () => {
        const attach = { type: 'coreclr', request: 'attach', name: 'Attach', processId: 42 };
        expect(provider.resolveDebugConfiguration(undefined, attach as any)).toBe(attach);
    });
});
