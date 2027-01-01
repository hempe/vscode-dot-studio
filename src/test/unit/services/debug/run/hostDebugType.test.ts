// launch.json keeps `coreclr` (the team's file works with every C# provider); with the host (vscode-roslyn-host) as the C# backend a
// `coreclr` start goes to the host's debugger, with the host's type
const registered: [string, unknown][] = [];
vi.mock('vscode', () => ({
    debug: { registerDebugConfigurationProvider: (type: string, provider: unknown) => { registered.push([type, provider]); return { dispose: () => undefined }; } },
    extensions: { getExtension: () => undefined },
    env: { uriScheme: 'vscode' },
}));

import { describe, expect, it, vi } from 'vitest';
import { HostDebugTypeProvider, registerHostDebugType, toHostBlazorConfiguration } from '../../../../../services/debug/run/hostDebugType';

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
        expect(new HostDebugTypeProvider(() => 'microsoft').resolveDebugConfiguration(undefined, blazor)).toBe(blazor);
        const clr = { ...launch, type: 'clr' };
        expect(new HostDebugTypeProvider(() => 'host').resolveDebugConfiguration(undefined, clr)).toBe(clr);
    });

    it('gives a standalone blazorwasm launch the host\'s Blazor type: no projectPath or dotNetConfig, its task the configuration\'s, no second build', () => {
        const standalone = {
            name: 'Startup', type: 'blazorwasm', request: 'launch', cwd: '${workspaceFolder}/WasmApp', projectPath: '${workspaceFolder}/WasmApp/WasmApp.csproj',
            url: 'http://localhost:5299', browser: 'chrome', browserConfig: { runtimeExecutable: '/usr/bin/brave' }, timeout: 60000, launchSettingsProfile: 'other',
            dotNetConfig: { args: ['run', '--launch-profile', 'other'], preLaunchTask: 'StartupPreBuild' },
        };
        expect(new HostDebugTypeProvider(() => 'host').resolveDebugConfiguration(undefined, standalone)).toEqual({
            name: 'Startup', type: 'csharpLanguageServer.blazorwasm', request: 'launch', cwd: '${workspaceFolder}/WasmApp', url: 'http://localhost:5299',
            browser: 'chrome', browserConfig: { runtimeExecutable: '/usr/bin/brave' }, timeout: 60000, launchSettingsProfile: 'other',
            preLaunchTask: 'StartupPreBuild', build: false,
        });
    });

    it('gives a hosted one the server\'s args and console from dotNetConfig, and keeps its program and env', () => {
        const hosted = {
            name: 'Startup', type: 'blazorwasm', request: 'launch', hosted: true, program: '${workspaceFolder}/WebApp/bin/Debug/net10.0/WebApp.dll',
            cwd: '${workspaceFolder}/WebApp', projectPath: '${workspaceFolder}/WebApp.Client/WebApp.Client.csproj', env: { ASPNETCORE_URLS: 'http://localhost:5266' },
            dotNetConfig: { console: 'internalConsole', args: ['--seed'], preLaunchTask: 'StartupPreBuild' },
        };
        expect(toHostBlazorConfiguration(hosted)).toEqual({
            name: 'Startup', type: 'csharpLanguageServer.blazorwasm', request: 'launch', hosted: true, program: '${workspaceFolder}/WebApp/bin/Debug/net10.0/WebApp.dll',
            cwd: '${workspaceFolder}/WebApp', env: { ASPNETCORE_URLS: 'http://localhost:5266' }, args: ['--seed'], console: 'internalConsole',
            preLaunchTask: 'StartupPreBuild', build: false,
        });
    });

    it('registers the rewrite for coreclr and the given providers for the host\'s type', () => {
        const other = {};
        registerHostDebugType([other]);
        expect(registered.map(([type]) => type)).toEqual(['coreclr', 'blazorwasm', 'csharpLanguageServer.dotnet']);
        expect(registered[2][1]).toBe(other);
    });
});
