import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const env = {
    workspacePath: '',
    browser: { name: 'Brave', kind: 'other', path: '/usr/bin/brave' } as { name: string; kind: string; path: string } | undefined,
    warnings: [] as string[],
    started: [] as { config: any; options: any }[],
    /** Only the Open VSX C# extension (netcoredbg) */
    netcoredbg: false,
    settingUpdates: [] as unknown[][],
    /** The C# backend (csharpBackend.ts): 'host' for vscode-roslyn-host, which has no blazorwasm debug type */
    backend: 'microsoft' as string | undefined,
};

vi.mock('vscode', () => ({
    workspace: {
        get workspaceFolders() { return [{ uri: { fsPath: env.workspacePath } }]; },
        getConfiguration: () => ({
            get: (_key: string, fallback: unknown) => fallback,
            inspect: () => ({}),
            update: async (...args: unknown[]) => { env.settingUpdates.push(args); },
        }),
    },
    window: {
        showWarningMessage: async (message: string) => { env.warnings.push(message); },
        showInformationMessage: async () => undefined,
        showQuickPick: async () => undefined,
    },
    debug: {
        startDebugging: async (_folder: unknown, config: any, options: any) => {
            env.started.push({ config, options });
            return true;
        },
    },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
}));

vi.mock('../../../../../services/debug/blazor/chromiumBrowser', () => ({
    findChromiumBrowser: () => env.browser,
}));

vi.mock('../../../../../services/debug/run/runWithoutDebugger', async () => ({
    ...(await vi.importActual<typeof import('../../../../../services/debug/run/runWithoutDebugger')>('../../../../../services/debug/run/runWithoutDebugger')),
    debuggerIsNetcoredbg: () => env.netcoredbg
}));

vi.mock('../../../../../services/shared/csharpBackend', async () => ({
    ...(await vi.importActual<typeof import('../../../../../services/shared/csharpBackend')>('../../../../../services/shared/csharpBackend')),
    csharpBackendKind: () => env.backend,
}));

vi.mock('../../../../../services/build/buildConfiguration', () => ({
    BuildConfiguration: { get active() { return 'Debug'; } },
}));

vi.mock('../../../../../services/debug/devCert/devCertCheck', () => ({
    checkDevCertificateBeforeStart: () => undefined,
}));

// The default output path instead of `dotnet msbuild` per launch entry (testSupport/targetPath.ts)
vi.mock('../../../../../services/debug/launch/targetFramework', async () => (await import('../../../testSupport/targetPath')).withoutMsbuild(await vi.importActual<typeof import('../../../../../services/debug/launch/targetFramework')>('../../../../../services/debug/launch/targetFramework')));

import { DebugConfigService } from '../../../../../services/debug/debugConfigService';
import { startupState } from '../../../../../services/debug/startupState';
import { parseJsonc } from '../../../../../core/jsonc';

const PROFILES = {
    http: { commandName: 'Project', launchBrowser: true, applicationUrl: 'http://localhost:5266', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } },
    other: { commandName: 'Project', launchBrowser: true, applicationUrl: 'http://localhost:5299' },
};

describe('DebugConfigService: Blazor WebAssembly apps', () => {
    let launchJsonPath: string;

    const writeProject = (name: string, xml: string) => {
        const dir = path.join(env.workspacePath, name);
        fs.mkdirSync(path.join(dir, 'Properties'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'Properties', 'launchSettings.json'), JSON.stringify({ profiles: PROFILES }));
        const projectPath = path.join(dir, `${name}.csproj`);
        fs.writeFileSync(projectPath, xml);
        return projectPath;
    };
    /** .NET 10's template: served by the DevServer, which has the debugging proxy; .NET 11's: by the Gateway, which has none */
    const standalone = (server: 'DevServer' | 'Gateway' = 'DevServer') => writeProject('WasmApp', '<Project Sdk="Microsoft.NET.Sdk.BlazorWebAssembly"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup>'
        + `<ItemGroup><PackageReference Include="${server === 'DevServer' ? 'Microsoft.AspNetCore.Components.WebAssembly.DevServer' : 'Microsoft.AspNetCore.Components.Gateway'}" Version="11.0.1" PrivateAssets="all" /></ItemGroup></Project>`);
    /** .NET 10's template calls app.UseWebAssemblyDebugging() in Development; .NET 11's does not (obsolete, ASPDEPR011) */
    const hosted = (debuggingProxy = true) => {
        writeProject('WebApp.Client', '<Project Sdk="Microsoft.NET.Sdk.BlazorWebAssembly"><PropertyGroup><TargetFramework>net10.0</TargetFramework>'
            + '<StaticWebAssetProjectMode>Default</StaticWebAssetProjectMode></PropertyGroup></Project>');
        const projectPath = writeProject('WebApp', '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup>'
            + '<ItemGroup><ProjectReference Include="..\\WebApp.Client\\WebApp.Client.csproj" />'
            + '<PackageReference Include="Microsoft.AspNetCore.Components.WebAssembly.Server" Version="10.0.14" /></ItemGroup></Project>');
        fs.writeFileSync(path.join(path.dirname(projectPath), 'Program.cs'), 'var app = WebApplication.CreateBuilder(args).Build();\n'
            + (debuggingProxy ? 'if (app.Environment.IsDevelopment())\n{\n    app.UseWebAssemblyDebugging();\n}\n' : '') + 'app.Run();\n');
        return projectPath;
    };
    const startup = () => parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations.find((config: any) => config.name === 'Startup');

    beforeEach(() => {
        env.workspacePath = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'blazor-debugconfig-')));
        env.browser = { name: 'Brave', kind: 'other', path: '/usr/bin/brave' };
        env.warnings = [];
        env.started = [];
        env.netcoredbg = false;
        env.backend = 'microsoft';
        env.settingUpdates = [];
        fs.mkdirSync(path.join(env.workspacePath, '.vscode'));
        launchJsonPath = path.join(env.workspacePath, '.vscode', 'launch.json');
    });

    afterEach(() => { fs.rmSync(env.workspacePath, { recursive: true, force: true }); });

    it('a standalone app becomes the startup project with a blazorwasm configuration on the chosen profile', async () => {
        const projectPath = standalone();
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, false, 'other');
        expect(startup()).toEqual({
            name: 'Startup', type: 'blazorwasm', request: 'launch', cwd: '${workspaceFolder}/WasmApp', projectPath: '${workspaceFolder}/WasmApp/WasmApp.csproj', url: 'http://localhost:5299',
            browser: 'chrome', browserConfig: { runtimeExecutable: '/usr/bin/brave' }, timeout: 60000, launchSettingsProfile: 'other',
            dotNetConfig: { args: ['run', '--launch-profile', 'other'], preLaunchTask: 'StartupPreBuild' },
        });
        // Everything that reads the startup project's entry accepts it
        expect(startupState.project()).toBe(projectPath);
        expect(startupState.framework()).toBe('net10.0');
        expect(startupState.snapshot.launchProfile).toBe('other');
        expect(DebugConfigService.startLaunchProfile(projectPath)?.name).toBe('other');
        expect(env.warnings).toEqual([]);
    });

    it('the server of a Blazor Web App gets hosted: true with its dll, the profile\'s URL and environment, and the build', async () => {
        const projectPath = hosted();
        await DebugConfigService.updateStartupConfiguration(projectPath);
        expect(startup()).toMatchObject({
            type: 'blazorwasm', hosted: true, program: '${workspaceFolder}/WebApp/bin/Debug/net10.0/WebApp.dll', cwd: '${workspaceFolder}/WebApp',
            // the client: the C# extension takes the framework and assets from it
            projectPath: '${workspaceFolder}/WebApp.Client/WebApp.Client.csproj',
            url: 'http://localhost:5266', launchSettingsProfile: 'http',
            env: { ASPNETCORE_URLS: 'http://localhost:5266', ASPNETCORE_ENVIRONMENT: 'Development' },
            dotNetConfig: { preLaunchTask: 'StartupPreBuild' },
        });
        expect(startupState.project()).toBe(projectPath);
    });

    it('the client of a Blazor Web App gets no blazorwasm entry of its own', async () => {
        hosted();
        await DebugConfigService.updateStartupConfiguration(path.join(env.workspacePath, 'WebApp.Client', 'WebApp.Client.csproj'));
        expect(startup().type).toBe('coreclr');
    });

    it('without a Chromium-based browser: the server only, said once', async () => {
        env.browser = undefined;
        const projectPath = hosted();
        await DebugConfigService.updateStartupConfiguration(projectPath);
        expect(startup()).toMatchObject({ type: 'coreclr', program: '${workspaceFolder}/WebApp/bin/Debug/net10.0/WebApp.dll', launchSettingsProfile: 'http' });
        await DebugConfigService.refreshStartupConfiguration();
        expect(env.warnings).toHaveLength(1);
        expect(env.warnings[0]).toContain('No Chromium-based browser');
    });

    it('with the host (vscode-roslyn-host), which has no blazorwasm debug type: the server in its debugger, the browser code not debugged, said once', async () => {
        env.backend = 'host';
        const projectPath = hosted();
        await DebugConfigService.updateStartupConfiguration(projectPath);
        // coreclr in launch.json, for the team's other C# extensions; the host's debugger takes it at the start (HostDebugTypeProvider)
        expect(startup()).toMatchObject({ type: 'coreclr', program: '${workspaceFolder}/WebApp/bin/Debug/net10.0/WebApp.dll', launchSettingsProfile: 'http' });
        await DebugConfigService.refreshStartupConfiguration();
        expect(env.warnings).toHaveLength(1);
        expect(env.warnings[0]).toContain('vscode-roslyn-host');
        expect(env.settingUpdates).toEqual([]);
        await DebugConfigService.updateStartupConfiguration(standalone());
        expect(startup()).toMatchObject({ type: 'dotnet-run', program: 'dotnet', args: ['run', '--no-build', '--launch-profile', 'http'] });
    });

    it('a standalone app without a browser runs its development server', async () => {
        env.browser = undefined;
        await DebugConfigService.updateStartupConfiguration(standalone());
        expect(startup()).toMatchObject({ type: 'dotnet-run', program: 'dotnet', args: ['run', '--no-build', '--launch-profile', 'http'], cwd: '${workspaceFolder}/WasmApp' });
        expect(startupState.project()).toBe(path.join(env.workspacePath, 'WasmApp', 'WasmApp.csproj'));
    });

    it('Ctrl+F5 starts the app without the browser debugger, built first', async () => {
        await DebugConfigService.updateStartupConfiguration(standalone(), undefined, false, 'other');
        await DebugConfigService.startStartupProject(true);
        expect(env.started).toHaveLength(1);
        expect(env.started[0].options).toEqual({ noDebug: true });
        expect(env.started[0].config).toMatchObject({
            name: 'Startup', type: 'dotnet-run', program: 'dotnet', args: ['run', '--no-build', '--launch-profile', 'other'],
            preLaunchTask: 'StartupPreBuild', serverReadyAction: { action: 'openExternally' },
        });
    });

    it('F5 starts the blazorwasm entry', async () => {
        await DebugConfigService.updateStartupConfiguration(standalone());
        await DebugConfigService.startStartupProject(false);
        expect(env.started).toEqual([{ config: startup(), options: { noDebug: false } }]);
        expect(env.started[0].config).toMatchObject({ name: 'Startup', type: 'blazorwasm' });
    });

    it('with the Open VSX C# extension, its vsdbg way of debugging WebAssembly is turned off in the workspace', async () => {
        env.netcoredbg = true;
        await DebugConfigService.updateStartupConfiguration(standalone());
        expect(env.settingUpdates).toEqual([['wasm.debug.useVSDbg', false, 2]]);
    });

    describe('with the Open VSX C# extension, an app without the debugging proxy (.NET 11\'s templates, #78)', () => {
        beforeEach(() => { env.netcoredbg = true; });

        it('a standalone app on the Gateway runs without the browser debugger, and says why', async () => {
            await DebugConfigService.updateStartupConfiguration(standalone('Gateway'));
            expect(startup()).toMatchObject({ type: 'dotnet-run', program: 'dotnet', args: ['run', '--no-build', '--launch-profile', 'http'] });
            expect(env.settingUpdates).toEqual([]);
            expect(env.warnings).toHaveLength(1);
            expect(env.warnings[0]).toContain('no debugging proxy');
            expect(env.warnings[0]).toContain('WasmApp');
        });

        it('a Blazor Web App\'s server without UseWebAssemblyDebugging: the server only in the debugger, said once', async () => {
            await DebugConfigService.updateStartupConfiguration(hosted(false));
            expect(startup()).toMatchObject({ type: 'coreclr', program: '${workspaceFolder}/WebApp/bin/Debug/net10.0/WebApp.dll' });
            await DebugConfigService.refreshStartupConfiguration();
            expect(env.warnings).toHaveLength(1);
            expect(env.warnings[0]).toContain('no debugging proxy');
        });

        it('a server that still calls UseWebAssemblyDebugging keeps the browser debugger', async () => {
            await DebugConfigService.updateStartupConfiguration(hosted(true));
            expect(startup()).toMatchObject({ type: 'blazorwasm', hosted: true });
            expect(env.warnings).toEqual([]);
        });
    });

    it('Microsoft\'s C# extension debugs an app on the Gateway in the browser (through vsdbg, no proxy needed)', async () => {
        await DebugConfigService.updateStartupConfiguration(standalone('Gateway'));
        expect(startup()).toMatchObject({ type: 'blazorwasm' });
        expect(env.warnings).toEqual([]);
    });

    it('a profile\'s project with Start Without Debugging gets the plain configuration', async () => {
        const projectPath = hosted();
        await DebugConfigService.updateStartupProfileConfiguration([
            { projectPath, name: 'Both: WebApp', noDebug: true },
        ], projectPath);
        const configs = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations;
        expect(configs.find((config: any) => config.name === 'Both: WebApp')).toMatchObject({ type: 'coreclr', noDebug: true });
    });
});
