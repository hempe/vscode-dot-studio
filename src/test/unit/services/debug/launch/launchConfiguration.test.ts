// Launch configuration as a pure function (architecture finding #22): which launch a project gets (the Aspire extension's, the C#
// extension's blazorwasm, clr, mono, coreclr, our run-without-debugger) is decided from gathered inputs, without MSBuild, files or
// extensions. The gathering (DebugConfigService.launchInputs) keeps its tests in debugConfigService*.test.ts.
import { describe, expect, it, vi } from "vitest";

import * as path from 'path';

vi.mock('vscode', () => ({}));

import { debugsBrowser, debugTypeFor, LaunchInputs, launchConfigurationFor, workspacePathVariable } from '../../../../../services/debug/launch/launchConfiguration';
import { LaunchProfile } from '../../../../../services/debug/launch/launchProfiles';

const workspacePath = path.resolve('/ws');
const projectPath = path.join(workspacePath, 'App', 'App.csproj');
const targetPath = path.join(workspacePath, 'App', 'bin', 'Debug', 'net10.0', 'App.dll');

const profile = (name: string, extra: Partial<LaunchProfile> = {}): LaunchProfile => ({ name, launchBrowser: false, ...extra });
const https = profile('https', { launchBrowser: true, applicationUrl: 'https://localhost:7275;http://localhost:5181' });
const brave = { name: 'Brave', kind: 'other' as const, path: '/usr/bin/brave' };
const edge = { name: 'Edge', kind: 'edge' as const, path: '/usr/bin/microsoft-edge' };

const inputs = (extra: Partial<LaunchInputs> = {}): LaunchInputs => ({
    projectPath, workspacePath, name: 'Startup', preLaunchTask: 'StartupPreBuild', mode: 'debug', profile: undefined,
    framework: 'net10.0', configuration: 'Debug', platform: 'Any CPU', isAppHost: false, aspireLauncher: false, targetPath,
    os: 'linux', console: 'integratedTerminal', ...extra,
});

describe('launchConfigurationFor: coreclr', () => {
    it('launches the output with the C# debugger, built by the pre-launch task, and hands back framework, configuration and platform', () => {
        expect(launchConfigurationFor(inputs())).toEqual({
            config: {
                name: 'Startup', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll', args: [],
                cwd: '${workspaceFolder}/App', console: 'integratedTerminal', stopAtEntry: false, preLaunchTask: 'StartupPreBuild',
            },
            framework: 'net10.0', configuration: 'Debug', platform: 'Any CPU', blazor: undefined, wasmWithoutVsdbg: false, buildProperties: [],
        });
    });

    it('a launch profile is applied by the debugger (launchSettingsProfile), its args are not written', () => {
        const { config } = launchConfigurationFor(inputs({ profile: profile('Staging', { commandLineArgs: '--Greeting hi', environmentVariables: { A: '1' } }) }));
        expect(config).toMatchObject({ launchSettingsProfile: 'Staging' });
        expect(config).not.toHaveProperty('args');
        expect(config).not.toHaveProperty('env');
        expect(config).not.toHaveProperty('serverReadyAction');
        expect(config).not.toHaveProperty('checkForDevCert');
    });

    it('opens the browser at the launchUrl for profiles with launchBrowser', () => {
        const { config } = launchConfigurationFor(inputs({ profile: profile('http', { launchBrowser: true, launchUrl: 'launch-info' }) }));
        expect(config.serverReadyAction).toEqual({ action: 'openExternally', pattern: '\\bNow listening on:\\s+(https?://\\S+)', uriFormat: '%s/launch-info' });
    });

    it("opens the listening URL itself without a launchUrl; the C# extension's own blocking certificate dialog is off (ours tells)", () => {
        const { config } = launchConfigurationFor(inputs({ profile: https }));
        expect(config).toMatchObject({ serverReadyAction: { uriFormat: '%s' }, checkForDevCert: false });
    });

    it('takes the console setting, no pre-launch task when none is given, and the name it is given', () => {
        const { config } = launchConfigurationFor(inputs({ name: 'Both: App', preLaunchTask: undefined, console: 'externalTerminal' }));
        expect(config).toMatchObject({ name: 'Both: App', console: 'externalTerminal' });
        expect(config).not.toHaveProperty('preLaunchTask');
    });

    it('an output outside the workspace keeps its absolute path', () => {
        const outside = path.resolve('/artifacts/bin/App/debug/App.dll');
        expect(launchConfigurationFor(inputs({ targetPath: outside })).config.program).toBe(outside);
    });

    it('an unknown framework is coreclr too', () => {
        expect(launchConfigurationFor(inputs({ framework: null })).config.type).toBe('coreclr');
    });
});

describe('launchConfigurationFor: .NET Framework', () => {
    it('runs under clr on Windows, like the others with the launch profile and the browser', () => {
        const { config } = launchConfigurationFor(inputs({ framework: 'net48', os: 'win32', profile: https }));
        expect(config).toMatchObject({ type: 'clr', stopAtEntry: false, launchSettingsProfile: 'https', checkForDevCert: false });
    });

    it("runs under mono elsewhere, which does not read launchSettings.json: the profile's arguments and environment go into the configuration", () => {
        const { config } = launchConfigurationFor(inputs({
            framework: 'net472', os: 'darwin',
            profile: profile('App', { launchBrowser: true, commandLineArgs: '--port 5000 "a b"', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } }),
        }));
        expect(config).toEqual({
            name: 'Startup', type: 'mono', request: 'launch', program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll',
            args: ['--port', '5000', 'a b'], env: { ASPNETCORE_ENVIRONMENT: 'Development' }, cwd: '${workspaceFolder}/App',
            console: 'integratedTerminal', preLaunchTask: 'StartupPreBuild',
        });
    });

    it('mono without a profile has no arguments and no environment', () => {
        const { config } = launchConfigurationFor(inputs({ framework: 'net48', os: 'linux' }));
        expect(config).toMatchObject({ type: 'mono', args: [] });
        expect(config).not.toHaveProperty('env');
    });

    it('F5 of a .NET Framework app built for x64 (#134): the x64 build\'s output, and its build properties for the pre-launch build', () => {
        const x64 = path.join(workspacePath, 'App', 'bin', 'x64', 'Debug', 'net48', 'App.exe');
        const decision = launchConfigurationFor(inputs({ framework: 'net48', os: 'win32', targetPath: x64, buildProperties: ['-property:PlatformTarget=x64'] }));
        expect(decision.config.type).toBe('clr');
        expect(decision.config.program).toBe('${workspaceFolder}/App/bin/x64/Debug/net48/App.exe');
        expect(decision.buildProperties).toEqual(['-property:PlatformTarget=x64']);
        expect(launchConfigurationFor(inputs({ isAppHost: true, aspireLauncher: true, buildProperties: ['-p:X=1'] })).buildProperties).toEqual(['-p:X=1']);
    });

    it('a Blazor project file on .NET Framework is no Blazor app', () => {
        const decision = launchConfigurationFor(inputs({ framework: 'net48', os: 'win32', blazor: { kind: 'standalone', browser: brave, netcoredbg: false, hasProxy: true } }));
        expect(decision.config.type).toBe('clr');
        expect(decision.blazor).toBeUndefined();
    });

    it.each([
        ['net48', 'win32', 'clr'], ['net472', 'linux', 'mono'], ['net20', 'darwin', 'mono'],
        ['net10.0', 'win32', 'coreclr'], ['netstandard2.0', 'linux', 'coreclr'], [null, 'win32', 'coreclr'],
    ] as const)('debugTypeFor(%s, %s) is %s', (framework, os, type) => {
        expect(debugTypeFor(framework, os)).toBe(type);
    });
});

describe('launchConfigurationFor: Aspire AppHost', () => {
    const appHost = path.join(workspacePath, 'Shop.AppHost', 'Shop.AppHost.csproj');

    it("with Microsoft's C# and Aspire extensions: the Aspire extension's launch of the project file, which debugs the services too", () => {
        expect(launchConfigurationFor(inputs({ projectPath: appHost, isAppHost: true, aspireLauncher: true, targetPath: undefined, profile: https }))).toEqual({
            config: {
                name: 'Startup', type: 'aspire', request: 'launch', program: '${workspaceFolder}/Shop.AppHost/Shop.AppHost.csproj',
                launchProfile: 'https', dashboardBrowser: 'openExternalBrowser', preLaunchTask: 'StartupPreBuild',
            },
            framework: 'net10.0', configuration: 'Debug', platform: 'Any CPU', wasmWithoutVsdbg: false, buildProperties: [],
        });
    });

    it('as a coreclr program the browser opens the dashboard logged in: its login URL with the token, not the first "Now listening on"', () => {
        const { config } = launchConfigurationFor(inputs({ projectPath: appHost, isAppHost: true, profile: https }));
        expect(config).toMatchObject({ type: 'coreclr', launchSettingsProfile: 'https', checkForDevCert: false });
        expect(config.serverReadyAction).toEqual({ action: 'openExternally', pattern: '\\bLogin to the dashboard at\\s+(https?://\\S+)', uriFormat: '%s' });
    });

    it('the Aspire launcher is only for an AppHost', () => {
        expect(launchConfigurationFor(inputs({ aspireLauncher: true })).config.type).toBe('coreclr');
    });
});

describe('launchConfigurationFor: Blazor WebAssembly', () => {
    const wasm = path.join(workspacePath, 'WasmApp', 'WasmApp.csproj');
    const server = path.join(workspacePath, 'WebApp', 'WebApp.csproj');
    const client = path.join(workspacePath, 'WebApp.Client', 'WebApp.Client.csproj');
    const other = profile('other', { launchBrowser: true, applicationUrl: 'http://localhost:5299' });

    it("a standalone app with a browser: the C# extension's blazorwasm, which starts the development server and debugs the browser's code", () => {
        const decision = launchConfigurationFor(inputs({ projectPath: wasm, profile: other, blazor: { kind: 'standalone', browser: brave, netcoredbg: false, hasProxy: true } }));
        expect(decision.config).toEqual({
            name: 'Startup', type: 'blazorwasm', request: 'launch', cwd: '${workspaceFolder}/WasmApp', projectPath: '${workspaceFolder}/WasmApp/WasmApp.csproj',
            url: 'http://localhost:5299', browser: 'chrome', browserConfig: { runtimeExecutable: '/usr/bin/brave' }, timeout: 60000, launchSettingsProfile: 'other',
            dotNetConfig: { args: ['run', '--launch-profile', 'other'], preLaunchTask: 'StartupPreBuild' },
        });
        expect(decision.blazor).toEqual({ kind: 'standalone', debugsBrowser: true });
        expect(decision.wasmWithoutVsdbg).toBe(false);
    });

    it("Edge is the C# extension's own browser", () => {
        const { config } = launchConfigurationFor(inputs({ projectPath: wasm, blazor: { kind: 'standalone', browser: edge, netcoredbg: false, hasProxy: true } }));
        expect(config.browser).toBe('edge');
        expect(config).not.toHaveProperty('browserConfig');
    });

    it('the server of a Blazor Web App: hosted, its dll, and its client as the project the C# extension takes the assets from', () => {
        const { config } = launchConfigurationFor(inputs({ projectPath: server, blazor: { kind: 'hosted', browser: brave, netcoredbg: false, hasProxy: true, clientProject: client } }));
        expect(config).toMatchObject({
            type: 'blazorwasm', hosted: true, program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll', cwd: '${workspaceFolder}/WebApp',
            projectPath: '${workspaceFolder}/WebApp.Client/WebApp.Client.csproj', dotNetConfig: { console: 'integratedTerminal', preLaunchTask: 'StartupPreBuild' },
        });
    });

    it('without a browser (or for Ctrl+F5): a standalone app runs its development server in our run-without-debugger adapter', () => {
        const decision = launchConfigurationFor(inputs({ projectPath: wasm, profile: other, blazor: { kind: 'standalone', netcoredbg: false, hasProxy: true } }));
        expect(decision.config).toMatchObject({
            type: 'dotnet-run', program: 'dotnet', args: ['run', '--no-build', '--launch-profile', 'other'], cwd: '${workspaceFolder}/WasmApp',
            launchSettingsProfile: 'other', serverReadyAction: { action: 'openExternally' },
        });
        expect(decision.blazor).toEqual({ kind: 'standalone', debugsBrowser: false, noProxy: false });
    });

    it('without a browser a hosted server is a plain coreclr launch', () => {
        const decision = launchConfigurationFor(inputs({ projectPath: server, profile: https, blazor: { kind: 'hosted', netcoredbg: false, hasProxy: true } }));
        expect(decision.config).toMatchObject({ type: 'coreclr', launchSettingsProfile: 'https' });
        expect(decision.blazor).toEqual({ kind: 'hosted', debugsBrowser: false, noProxy: false });
    });

    it("with the Open VSX C# extension and the debugging proxy: the browser is debugged, and its vsdbg way has to go (#78)", () => {
        const decision = launchConfigurationFor(inputs({ projectPath: wasm, blazor: { kind: 'standalone', browser: brave, netcoredbg: true, hasProxy: true } }));
        expect(decision.config.type).toBe('blazorwasm');
        expect(decision.wasmWithoutVsdbg).toBe(true);
    });

    it('with the Open VSX C# extension and no proxy (.NET 11 templates): the app without the browser debugger, noProxy said', () => {
        const standalone = launchConfigurationFor(inputs({ projectPath: wasm, blazor: { kind: 'standalone', browser: brave, netcoredbg: true, hasProxy: false } }));
        expect(standalone.config.type).toBe('dotnet-run');
        expect(standalone.blazor).toEqual({ kind: 'standalone', debugsBrowser: false, noProxy: true });
        expect(standalone.wasmWithoutVsdbg).toBe(false);
        const hosted = launchConfigurationFor(inputs({ projectPath: server, blazor: { kind: 'hosted', browser: brave, netcoredbg: true, hasProxy: false } }));
        expect(hosted.config.type).toBe('coreclr');
        expect(hosted.blazor).toEqual({ kind: 'hosted', debugsBrowser: false, noProxy: true });
    });

    it('with the host (vscode-roslyn-host), which has no blazorwasm type: the app without the browser debugger, noWasmDebugger said', () => {
        const standalone = launchConfigurationFor(inputs({ projectPath: wasm, blazor: { kind: 'standalone', browser: brave, netcoredbg: false, hasProxy: true, noWasmDebugger: true } }));
        expect(standalone.config.type).toBe('dotnet-run');
        expect(standalone.blazor).toEqual({ kind: 'standalone', debugsBrowser: false, noProxy: false, noWasmDebugger: true });
        const hosted = launchConfigurationFor(inputs({ projectPath: server, blazor: { kind: 'hosted', browser: brave, netcoredbg: false, hasProxy: true, noWasmDebugger: true } }));
        // coreclr in launch.json: the host's debugger takes it at the start (HostDebugTypeProvider)
        expect(hosted.config.type).toBe('coreclr');
        expect(hosted.blazor).toEqual({ kind: 'hosted', debugsBrowser: false, noProxy: false, noWasmDebugger: true });
        expect(debugsBrowser({ kind: 'hosted', browser: brave, netcoredbg: false, hasProxy: true, noWasmDebugger: true })).toBe(false);
    });

    it('debugsBrowser: a browser, and a proxy wherever netcoredbg needs one', () => {
        expect(debugsBrowser(undefined)).toBe(false);
        expect(debugsBrowser({ kind: 'standalone', netcoredbg: false, hasProxy: true })).toBe(false);
        expect(debugsBrowser({ kind: 'standalone', browser: brave, netcoredbg: false, hasProxy: false })).toBe(true);
        expect(debugsBrowser({ kind: 'hosted', browser: brave, netcoredbg: true, hasProxy: false })).toBe(false);
        expect(debugsBrowser({ kind: 'hosted', browser: brave, netcoredbg: true, hasProxy: true })).toBe(true);
    });
});

describe('workspacePathVariable', () => {
    it('a path below the workspace as ${workspaceFolder}/..., with forward slashes', () => {
        expect(workspacePathVariable(path.join(workspacePath, 'a', 'b.dll'), workspacePath)).toBe('${workspaceFolder}/a/b.dll');
    });

    it('a path outside it as it is', () => {
        const outside = path.resolve('/elsewhere/b.dll');
        expect(workspacePathVariable(outside, workspacePath)).toBe(outside);
    });
});
