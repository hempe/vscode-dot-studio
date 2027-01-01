// launch.json keeps `coreclr` (the team's file works with every C# provider); with the host (vscode-roslyn-host) as the C# backend a
// `coreclr` start goes to the host's debugger, with the host's type
const registered: [string, unknown][] = [];
vi.mock('vscode', () => ({
    debug: { registerDebugConfigurationProvider: (type: string, provider: unknown) => { registered.push([type, provider]); return { dispose: () => undefined }; } },
    extensions: { getExtension: () => undefined },
    env: { uriScheme: 'vscode' },
}));

import { describe, expect, it, vi } from 'vitest';
import { HostDebugTypeProvider, registerHostDebugType } from '../../../../../services/debug/run/hostDebugType';

const launch = { type: 'coreclr', request: 'launch', name: 'Startup', program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll', launchSettingsProfile: 'http', preLaunchTask: 'StartupPreBuild' };

describe('HostDebugTypeProvider', () => {
    it('gives a coreclr launch or attach the host\'s type when the host is the backend, everything else kept', () => {
        const provider = new HostDebugTypeProvider(() => 'host');
        expect(provider.resolveDebugConfiguration(undefined, launch)).toEqual({ ...launch, type: 'csharpLanguageServer.dotnet' });
        const attach = { type: 'coreclr', request: 'attach', name: 'Attach', processId: 42 };
        expect(provider.resolveDebugConfiguration(undefined, attach)).toEqual({ ...attach, type: 'csharpLanguageServer.dotnet' });
    });

    it('leaves coreclr to the C# extensions, and other types alone', () => {
        for (const backend of ['microsoft', 'openSource', undefined]) {
            expect(new HostDebugTypeProvider(() => backend).resolveDebugConfiguration(undefined, launch)).toBe(launch);
        }
        const blazor = { ...launch, type: 'blazorwasm' };
        expect(new HostDebugTypeProvider(() => 'host').resolveDebugConfiguration(undefined, blazor)).toBe(blazor);
    });

    it('registers the rewrite for coreclr and the given providers for the host\'s type', () => {
        const other = {};
        registerHostDebugType([other]);
        expect(registered.map(([type]) => type)).toEqual(['coreclr', 'csharpLanguageServer.dotnet']);
        expect(registered[1][1]).toBe(other);
    });
});
