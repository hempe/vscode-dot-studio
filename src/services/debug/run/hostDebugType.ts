import * as vscode from 'vscode';
import { HOST_DEBUG_TYPE } from '../../shared/csharpExtensionCheck';
import { csharpBackendKind } from '../../shared/csharpBackend';

/**
 * `coreclr` launches and attaches go to the host's debugger when the host (vscode-roslyn-host) is the C# backend: nothing else answers
 * to `coreclr` then. launch.json keeps `coreclr`, so the team's file works the same with Microsoft's C# extension, the Open VSX one
 * and the host. VS Code resolves a configuration whose type changed again with the new type's providers (the host's and ours, see
 * registerHostDebugType), then starts the host's adapter. The host's type takes `program`, `args`, `cwd`, `env` and `stopAtEntry` as
 * `coreclr` does; the launch profile and Ctrl+F5 are applied by RunWithoutDebuggerProvider, as for netcoredbg of the Open VSX extension.
 */
export class HostDebugTypeProvider implements vscode.DebugConfigurationProvider {
    constructor(private readonly backend: () => string | undefined = csharpBackendKind) { }

    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        if (config.type !== 'coreclr' || this.backend() !== 'host') {
            return config;
        }
        return { ...config, type: HOST_DEBUG_TYPE };
    }
}

/**
 * Registers the rewrite for `coreclr`, and for the host's type the providers a `coreclr` start has: after the rewrite VS Code asks
 * only the host type's providers for the later steps (resolveDebugConfigurationWithSubstitutedVariables). Call after the other
 * `coreclr` providers, so theirs run before the type changes.
 */
export function registerHostDebugType(hostTypeProviders: readonly vscode.DebugConfigurationProvider[]): vscode.Disposable[] {
    return [
        vscode.debug.registerDebugConfigurationProvider('coreclr', new HostDebugTypeProvider()),
        ...hostTypeProviders.map(provider => vscode.debug.registerDebugConfigurationProvider(HOST_DEBUG_TYPE, provider)),
    ];
}
