import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const settings = { values: {} as Record<string, unknown>, updates: [] as unknown[][] };
vi.mock('vscode', () => ({
    workspace: {
        getConfiguration: () => ({
            inspect: () => settings.values,
            update: async (...args: unknown[]) => { settings.updates.push(args); },
        }),
    },
    extensions: { getExtension: () => undefined },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
}));

import { BROWSER_START_TIMEOUT_MS, blazorDebugConfiguration, ensureWasmDebuggingWithoutVsdbg, hasWasmDebuggingProxy, profileUrl, standaloneRunSettings } from '../../../../../services/debug/blazor/blazorLaunch';
import { LaunchProfile } from '../../../../../services/debug/launch/launchProfiles';

const profile = (fields: Partial<LaunchProfile> = {}): LaunchProfile => ({ name: 'http', launchBrowser: true, applicationUrl: 'http://localhost:5266', ...fields });
const brave = { name: 'Brave', kind: 'other' as const, path: '/usr/bin/brave' };

describe('profileUrl', () => {
    it('is the first applicationUrl, with a relative launchUrl after it, or an absolute launchUrl', () => {
        expect(profileUrl(profile({ applicationUrl: 'https://localhost:7020;http://localhost:5266' }))).toBe('https://localhost:7020');
        expect(profileUrl(profile({ launchUrl: 'counter' }))).toBe('http://localhost:5266/counter');
        expect(profileUrl(profile({ applicationUrl: 'http://localhost:5266/', launchUrl: '/counter' }))).toBe('http://localhost:5266/counter');
        expect(profileUrl(profile({ launchUrl: 'http://example.test/x' }))).toBe('http://example.test/x');
    });

    it('is undefined without a profile or URL', () => {
        expect(profileUrl(undefined)).toBeUndefined();
        expect(profileUrl(profile({ applicationUrl: undefined }))).toBeUndefined();
    });
});

describe('blazorDebugConfiguration', () => {
    let projectDir: string;
    beforeEach(() => {
        projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blazor-launch-'));
        fs.mkdirSync(path.join(projectDir, 'Properties'));
        fs.writeFileSync(path.join(projectDir, 'Properties', 'launchSettings.json'), JSON.stringify({
            profiles: {
                http: { commandName: 'Project', applicationUrl: 'http://localhost:5062', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } },
                args: { commandName: 'Project', applicationUrl: 'http://localhost:5063', commandLineArgs: '--seed 1' },
            },
        }));
    });
    afterEach(() => { fs.rmSync(projectDir, { recursive: true, force: true }); });

    const launch = { name: 'Startup', cwd: '${workspaceFolder}/App', program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll', console: 'integratedTerminal' };

    it('a standalone app: dotnet run with the chosen profile, its URL, the browser by path', () => {
        const config = blazorDebugConfiguration({ ...launch, projectDir, kind: 'standalone', profile: profile({ name: 'other', applicationUrl: 'http://localhost:5299' }), preLaunchTask: 'StartupPreBuild' }, brave);
        expect(config).toEqual({
            name: 'Startup', type: 'blazorwasm', request: 'launch', cwd: '${workspaceFolder}/App', url: 'http://localhost:5299',
            browser: 'chrome', browserConfig: { runtimeExecutable: '/usr/bin/brave' }, timeout: BROWSER_START_TIMEOUT_MS, launchSettingsProfile: 'other',
            dotNetConfig: { args: ['run', '--launch-profile', 'other'], preLaunchTask: 'StartupPreBuild' },
        });
    });

    it('a hosted app (a Blazor Web App\'s server): its dll, the profile\'s URLs, environment and arguments, the build before', () => {
        const http = blazorDebugConfiguration({ ...launch, projectDir, kind: 'hosted', profile: profile({ applicationUrl: 'http://localhost:5062' }), preLaunchTask: 'StartupPreBuild' }, brave);
        expect(http).toMatchObject({
            type: 'blazorwasm', hosted: true, program: launch.program, url: 'http://localhost:5062', launchSettingsProfile: 'http',
            env: { ASPNETCORE_URLS: 'http://localhost:5062', ASPNETCORE_ENVIRONMENT: 'Development' },
            dotNetConfig: { console: 'integratedTerminal', preLaunchTask: 'StartupPreBuild' },
        });
        const withArgs = blazorDebugConfiguration({ ...launch, projectDir, kind: 'hosted', profile: profile({ name: 'args', applicationUrl: 'http://localhost:5063' }) }, brave);
        expect(withArgs.dotNetConfig).toEqual({ console: 'integratedTerminal', args: ['--seed', '1'] });
        expect(withArgs.env).toEqual({ ASPNETCORE_URLS: 'http://localhost:5063' });
    });

    it('Edge and Chrome are the C# extension\'s own browser values, without a path', () => {
        const edge = blazorDebugConfiguration({ ...launch, projectDir, kind: 'standalone', profile: undefined }, { name: 'Edge', kind: 'edge', path: 'x' });
        expect(edge).toMatchObject({ browser: 'edge' });
        expect(edge).not.toHaveProperty('browserConfig');
        expect(edge).not.toHaveProperty('url');
        expect(edge.dotNetConfig).toEqual({ args: ['run'] });
        expect(blazorDebugConfiguration({ ...launch, projectDir, kind: 'standalone', profile: undefined }, { name: 'Chrome', kind: 'chrome', path: 'x' }).browser).toBe('chrome');
    });

    it('waits a minute for the browser\'s DevTools port, not the C# extension\'s 30 s (a cold Edge took 31 s on a busy machine)', () => {
        expect(BROWSER_START_TIMEOUT_MS).toBe(60000);
        for (const kind of ['standalone', 'hosted'] as const) {
            expect(blazorDebugConfiguration({ ...launch, projectDir, kind, profile: undefined }, brave).timeout).toBe(60000);
        }
    });
});

describe('standaloneRunSettings', () => {
    it('runs the development server, built before', () => {
        expect(standaloneRunSettings(profile())).toEqual({ program: 'dotnet', args: ['run', '--no-build', '--launch-profile', 'http'] });
        expect(standaloneRunSettings(undefined)).toEqual({ program: 'dotnet', args: ['run', '--no-build'] });
    });
});

describe('ensureWasmDebuggingWithoutVsdbg', () => {
    beforeEach(() => { settings.values = {}; settings.updates = []; });

    it('turns csharp.wasm.debug.useVSDbg off in the workspace when nobody has set it', async () => {
        await ensureWasmDebuggingWithoutVsdbg();
        expect(settings.updates).toEqual([['wasm.debug.useVSDbg', false, 2]]);
    });

    it('leaves a value someone set', async () => {
        settings.values = { globalValue: true };
        await ensureWasmDebuggingWithoutVsdbg();
        settings.values = { workspaceValue: false };
        await ensureWasmDebuggingWithoutVsdbg();
        expect(settings.updates).toEqual([]);
    });
});

describe('hasWasmDebuggingProxy (#78)', () => {
    const files = (contents: Record<string, string>) => ({
        read: (file: string) => { if (!(file in contents)) throw new Error('ENOENT'); return contents[file]; },
        sources: () => Object.keys(contents).filter(file => file.endsWith('.cs')),
    });
    const project = (packages: string) => `<Project Sdk="Microsoft.NET.Sdk.BlazorWebAssembly"><ItemGroup>${packages}</ItemGroup></Project>`;

    it('a standalone app has it from the DevServer package, not from .NET 11\'s Gateway', () => {
        const devServer = project('<PackageReference Include="Microsoft.AspNetCore.Components.WebAssembly.DevServer" Version="10.0.14" PrivateAssets="all" />');
        const gateway = project('<PackageReference Include="Microsoft.AspNetCore.Components.Gateway" Version="11.0.1" PrivateAssets="all" />');
        const commented = project('<!-- <PackageReference Include="Microsoft.AspNetCore.Components.WebAssembly.DevServer" /> -->');
        expect(hasWasmDebuggingProxy('standalone', '/a/App.csproj', files({ '/a/App.csproj': devServer }))).toBe(true);
        expect(hasWasmDebuggingProxy('standalone', '/a/App.csproj', files({ '/a/App.csproj': gateway }))).toBe(false);
        expect(hasWasmDebuggingProxy('standalone', '/a/App.csproj', files({ '/a/App.csproj': commented }))).toBe(false);
        expect(hasWasmDebuggingProxy('standalone', '/a/App.csproj', files({}))).toBe(false);
    });

    it('a Blazor Web App\'s server has it when its code calls UseWebAssemblyDebugging (not in a comment)', () => {
        const program = (body: string) => files({ '/a/Server.csproj': '<Project />', '/a/Program.cs': `var app = builder.Build();\n${body}\napp.Run();` });
        expect(hasWasmDebuggingProxy('hosted', '/a/Server.csproj', program('    app.UseWebAssemblyDebugging();'))).toBe(true);
        expect(hasWasmDebuggingProxy('hosted', '/a/Server.csproj', program(''))).toBe(false);
        expect(hasWasmDebuggingProxy('hosted', '/a/Server.csproj', program('    // app.UseWebAssemblyDebugging();'))).toBe(false);
    });

    it('looks through the server\'s C# files, without bin and obj', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasm-proxy-'));
        try {
            fs.mkdirSync(path.join(dir, 'Startup'), { recursive: true });
            fs.mkdirSync(path.join(dir, 'obj'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'obj', 'Generated.cs'), 'app.UseWebAssemblyDebugging();');
            expect(hasWasmDebuggingProxy('hosted', path.join(dir, 'Server.csproj'))).toBe(false);
            fs.writeFileSync(path.join(dir, 'Startup', 'Pipeline.cs'), 'app.UseWebAssemblyDebugging();');
            expect(hasWasmDebuggingProxy('hosted', path.join(dir, 'Server.csproj'))).toBe(true);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
