import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import { logger } from '../../../core/logger';
import { RUN_DEBUG_TYPE, RunConfiguration, launchProfileSettings } from '../run/runWithoutDebugger';

/**
 * PROBE (branch probe/own-debugger, 2026-12-19), not a product feature: our own .NET debugger next to (or instead of) the C# extensions'.
 * Off unless the user settings name an adapter (undeclared on purpose, so nothing shows in the Settings UI):
 *   "shinobi.probe.ownDebugger": ["/path/to/netcoredbg", "--interpreter=vscode"]      (or clrdbg: ["/path/to/clrdbg"],
 *                                                                                      SharpDbg: ["dotnet", "/path/SharpDbg.Cli.dll", "--interpreter=vscode"])
 * Every `coreclr` launch and attach (F5 / Ctrl+F5 / Startup compound, Attach to Process, Debug Test) is turned into our type
 * `shinobi-dotnet`, whose adapter is that command (DAP over stdio), through a small proxy that can patch the adapter's messages.
 */
export const OWN_DEBUG_TYPE = 'shinobi-dotnet';

const log = logger('OwnDebuggerProbe');

/** The adapter command from the probe setting; undefined when the probe is off */
export function ownDebuggerCommand(): string[] | undefined {
    const command = vscode.workspace.getConfiguration('shinobi').get<unknown>('probe.ownDebugger');
    return Array.isArray(command) && command.length > 0 && command.every(part => typeof part === 'string') ? command as string[] : undefined;
}

/** `coreclr` -> ours; a `noDebug` launch -> the run adapter (every open adapter tried starts the program under the debugger anyway) */
export class OwnDebuggerRedirect implements vscode.DebugConfigurationProvider {
    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        if (config.type !== 'coreclr' || !ownDebuggerCommand()) {
            return config;
        }
        if (config.request === 'launch' && config.noDebug && !process.env.SHINOBI_PROBE_KEEP_NODEBUG) {
            log.info(`Probe: ${config.name} without a debugger (${RUN_DEBUG_TYPE})`);
            return { ...config, type: RUN_DEBUG_TYPE };
        }
        log.info(`Probe: ${config.name} (${config.request}) through our own debugger`);
        return { ...config, type: OWN_DEBUG_TYPE };
    }
}

/** After variable substitution: the launch profile's arguments, URLs and environment, under the configuration's own (as Microsoft's debugger does) */
export class OwnDebuggerLaunchProfile implements vscode.DebugConfigurationProvider {
    resolveDebugConfigurationWithSubstitutedVariables(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        if (config.request !== 'launch' || !config.launchSettingsProfile) {
            return config;
        }
        const { args, env, found } = launchProfileSettings(config as RunConfiguration);
        if (!found) {
            return config;
        }
        // clrdbg would read the profile itself only from launchSettingsFilePath, and then let it replace env and args
        const { launchSettingsProfile: _profile, ...rest } = config;
        return { ...rest, args, env };
    }
}

export class OwnDebuggerFactory implements vscode.DebugAdapterDescriptorFactory {
    createDebugAdapterDescriptor(session: vscode.DebugSession): vscode.DebugAdapterDescriptor | undefined {
        const command = ownDebuggerCommand();
        if (!command) {
            void vscode.window.showErrorMessage('The own-debugger probe is off: "shinobi.probe.ownDebugger" names no adapter.');
            return undefined;
        }
        log.info(`Probe: starting ${command.join(' ')} for ${session.name}`);
        return new vscode.DebugAdapterInlineImplementation(new AdapterProxy(command));
    }
}

type Message = { type: string; seq: number; command?: string; event?: string; success?: boolean; body?: any; arguments?: any };

/**
 * Starts the adapter and passes DAP messages both ways. What it changes (netcoredbg only): the exception filters get readable labels
 * and `supportsCondition`, which netcoredbg honours (probed over DAP) but does not announce, so VS Code greys out Edit Condition...
 */
export class AdapterProxy implements vscode.DebugAdapter {
    private readonly sent = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
    readonly onDidSendMessage = this.sent.event;
    private readonly child: ChildProcess;
    private buffer = Buffer.alloc(0);
    private readonly netcoredbg: boolean;
    private readonly started = Date.now();

    constructor(command: string[]) {
        this.netcoredbg = /netcoredbg/i.test(command[0]);
        this.child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'pipe'] });
        this.child.stdout!.on('data', (chunk: Buffer) => this.receive(chunk));
        this.child.stderr!.on('data', (chunk: Buffer) => log.debug(`adapter stderr: ${chunk}`));
        this.child.on('error', error => this.output(`Could not start the debug adapter ${command[0]}: ${error.message}\n`));
        this.child.on('exit', code => {
            log.info(`Probe: adapter exited (${code}) after ${Date.now() - this.started} ms`);
            this.sent.fire({ type: 'event', seq: 0, event: 'terminated' } as vscode.DebugProtocolMessage);
        });
    }

    handleMessage(message: vscode.DebugProtocolMessage): void {
        const text = JSON.stringify(message);
        this.child.stdin?.write(`Content-Length: ${Buffer.byteLength(text, 'utf8')}\r\n\r\n${text}`);
    }

    private receive(chunk: Buffer): void {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        for (;;) {
            const head = this.buffer.indexOf('\r\n\r\n');
            if (head < 0) {
                return;
            }
            const length = Number(/Content-Length: *(\d+)/i.exec(this.buffer.subarray(0, head).toString('ascii'))?.[1] ?? NaN);
            if (Number.isNaN(length) || this.buffer.length < head + 4 + length) {
                return;
            }
            const message = JSON.parse(this.buffer.subarray(head + 4, head + 4 + length).toString('utf8')) as Message;
            this.buffer = this.buffer.subarray(head + 4 + length);
            this.sent.fire(this.patch(message) as vscode.DebugProtocolMessage);
        }
    }

    private patch(message: Message): Message {
        if (this.netcoredbg && message.type === 'response' && message.command === 'initialize' && message.body?.exceptionBreakpointFilters) {
            const labels: Record<string, string> = { all: 'All Exceptions', 'user-unhandled': 'User-Unhandled Exceptions' };
            message.body.exceptionBreakpointFilters = message.body.exceptionBreakpointFilters.map((filter: any) => ({
                ...filter,
                label: labels[filter.filter] ?? filter.label,
                supportsCondition: true,
                conditionDescription: 'Exception types, comma-separated; !Type to ignore one',
            }));
        }
        return message;
    }

    private output(text: string): void {
        this.sent.fire({ type: 'event', seq: 0, event: 'output', body: { category: 'stderr', output: text } } as vscode.DebugProtocolMessage);
    }

    dispose(): void {
        if (this.child.exitCode === null) {
            this.child.kill();
        }
        this.sent.dispose();
    }
}

/** Registers the probe (always; it does nothing while the setting is unset) */
export function registerOwnDebuggerProbe(): vscode.Disposable[] {
    return [
        vscode.debug.registerDebugConfigurationProvider('coreclr', new OwnDebuggerRedirect()),
        vscode.debug.registerDebugConfigurationProvider(OWN_DEBUG_TYPE, new OwnDebuggerLaunchProfile()),
        vscode.debug.registerDebugAdapterDescriptorFactory(OWN_DEBUG_TYPE, new OwnDebuggerFactory()),
    ];
}
