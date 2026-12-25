import * as vscode from 'vscode';
import { setLogSink } from '../core/logger';
import { recentLog } from '../core/recentLog';

/** All logs go to Output > "Shinobi .NET Studio"; "Developer: Set Log Level" picks how much. Show Log opens it. */
export function registerLogging(context: vscode.ExtensionContext): void {
    const logChannel = vscode.window.createOutputChannel('Shinobi .NET Studio', { log: true });
    // Messages below the channel's level are dropped before they are built: an object in a debug line is not dumped for nothing.
    // The newest lines are also kept in memory for Report Issue (core/recentLog.ts)
    const levels = { trace: vscode.LogLevel.Trace, debug: vscode.LogLevel.Debug, info: vscode.LogLevel.Info, warn: vscode.LogLevel.Warning, error: vscode.LogLevel.Error };
    setLogSink({
        enabled: level => logChannel.logLevel !== vscode.LogLevel.Off && logChannel.logLevel <= levels[level],
        trace: message => { recentLog.add('trace', message); logChannel.trace(message); },
        debug: message => { recentLog.add('debug', message); logChannel.debug(message); },
        info: message => { recentLog.add('info', message); logChannel.info(message); },
        warn: message => { recentLog.add('warn', message); logChannel.warn(message); },
        error: message => { recentLog.add('error', message); logChannel.error(message); },
    });
    context.subscriptions.push(
        logChannel,
        { dispose: () => setLogSink(undefined) },
        vscode.commands.registerCommand('shinobi.showLog', () => logChannel.show())
    );
}
