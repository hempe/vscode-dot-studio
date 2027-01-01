import * as vscode from 'vscode';
import { logger } from '../../../core/logger';
import { debuggerIsNetcoredbg } from '../run/runWithoutDebugger';

const log = logger('PipeTransportProbe');

/**
 * PROBE (probe/2.1-sharpdbg), not for release. The Open VSX C# extension (muhammad-sammy.csharp) starts `pipeTransport.debuggerPath`
 * with `pipeTransport.debuggerArgs` instead of its own netcoredbg when a `coreclr` configuration has them (its debug adapter factory,
 * dist/extension.js: `typeof pipeTransport == "object" ? debuggerPath ?? <netcoredbg>`). This provider adds that to every `coreclr`
 * start while the undeclared user setting `shinobi.probe.debugAdapter` is a command line (["/path/dotnet", "/path/SharpDbg.Cli.dll",
 * "--interpreter=vscode"]) and the Open VSX extension is the `coreclr` debugger. The type stays `coreclr`: launch.json, Attach to
 * Process, Debug Test and F5 of the Solution Explorer go through the C# extension as before, only the adapter process differs.
 */
export class PipeTransportProbe implements vscode.DebugConfigurationProvider {
    resolveDebugConfiguration(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        const command = vscode.workspace.getConfiguration('shinobi.probe').get<string[]>('debugAdapter');
        if (!command?.length || config.noDebug || config.pipeTransport || !debuggerIsNetcoredbg()) {
            return config;
        }
        // an attach without a process: with pipeTransport the C# extension would list the processes of a remote machine
        if (config.request === 'attach' && !config.processId && !config.processName) {
            return config;
        }
        log.info(`Probe: ${config.request} "${config.name}" through ${command.join(' ')}`);
        return {
            ...config,
            // the C# extension sets no cwd itself once pipeTransport is there
            cwd: config.cwd ?? folder?.uri.fsPath,
            pipeTransport: { debuggerPath: command[0], debuggerArgs: command.slice(1) },
        };
    }
}
