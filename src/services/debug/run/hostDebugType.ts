import * as vscode from 'vscode';
import { HOST_BLAZOR_DEBUG_TYPE, HOST_DEBUG_TYPE } from '../../shared/csharpExtensionCheck';
import { csharpBackendKind } from '../../shared/csharpBackend';

/**
 * `coreclr` launches and attaches go to the host's debugger when the host (vscode-roslyn-host) is the C# backend, `blazorwasm` to its
 * Blazor WebAssembly debugger: nothing else answers to these types then. launch.json keeps `coreclr`, so the team's file works the same with Microsoft's C# extension, the Open VSX one
 * and the host. VS Code resolves a configuration whose type changed again with the new type's providers (the host's and ours, see
 * registerHostDebugType), then starts the host's adapter. The host's type takes `program`, `args`, `cwd`, `env` and `stopAtEntry` as
 * `coreclr` does; the launch profile and Ctrl+F5 are applied by RunWithoutDebuggerProvider, as for netcoredbg of the Open VSX extension.
 */
export class HostDebugTypeProvider implements vscode.DebugConfigurationProvider {
    constructor(private readonly backend: () => string | undefined = csharpBackendKind) { }

    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        if (this.backend() !== 'host') {
            return config;
        }
        if (config.type === 'coreclr') {
            return { ...config, type: HOST_DEBUG_TYPE };
        }
        if (config.type === 'blazorwasm') {
            return toHostBlazorConfiguration(config);
        }
        return config;
    }
}

/**
 * A `blazorwasm` configuration as the host's Blazor WebAssembly type takes it. Its attributes are named like Microsoft's (url,
 * launchSettingsProfile, browser, browserConfig, hosted, program, env, timeout, cwd); what differs:
 * - `projectPath` (Microsoft's: the WebAssembly client) goes: the host takes the project in `cwd`, the app itself or the server that
 *   hands it out, and finds the client from there
 * - `dotNetConfig` goes: its `preLaunchTask` (our StartupPreBuild) becomes the configuration's, which VS Code runs; a hosted server's
 *   `args` and `console` move up; the standalone app's `dotnet run --launch-profile` is the host's own, from launchSettingsProfile
 * - `build: false`: we build before F5 (the preLaunchTask), the host must not build the server again
 */
export function toHostBlazorConfiguration(config: vscode.DebugConfiguration): vscode.DebugConfiguration {
    const { projectPath: _projectPath, dotNetConfig, ...rest } = config as vscode.DebugConfiguration & {
        projectPath?: string; dotNetConfig?: { preLaunchTask?: string; args?: string[]; console?: string };
    };
    const preLaunchTask = rest.preLaunchTask ?? dotNetConfig?.preLaunchTask;
    return {
        ...rest,
        type: HOST_BLAZOR_DEBUG_TYPE,
        ...(rest.hosted && dotNetConfig?.args && !rest.args && { args: dotNetConfig.args }),
        ...(rest.hosted && dotNetConfig?.console && !rest.console && { console: dotNetConfig.console }),
        ...(preLaunchTask && { preLaunchTask }),
        build: false,
    };
}

/**
 * Registers the rewrite for `coreclr`, and for the host's type the providers a `coreclr` start has: after the rewrite VS Code asks
 * only the host type's providers for the later steps (resolveDebugConfigurationWithSubstitutedVariables). Call after the other
 * `coreclr` providers, so theirs run before the type changes.
 */
export function registerHostDebugType(hostTypeProviders: readonly vscode.DebugConfigurationProvider[]): vscode.Disposable[] {
    return [
        vscode.debug.registerDebugConfigurationProvider('coreclr', new HostDebugTypeProvider()),
        vscode.debug.registerDebugConfigurationProvider('blazorwasm', new HostDebugTypeProvider()),
        ...hostTypeProviders.map(provider => vscode.debug.registerDebugConfigurationProvider(HOST_DEBUG_TYPE, provider)),
    ];
}
