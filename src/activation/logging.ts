import * as vscode from 'vscode';
import { setLogSink } from '../core/logger';

/** All logs go to Output > "Shinobi .NET Studio"; "Developer: Set Log Level" picks how much. Show Log opens it. */
export function registerLogging(context: vscode.ExtensionContext): void {
    const logChannel = vscode.window.createOutputChannel('Shinobi .NET Studio', { log: true });
    // Messages below the channel's level are dropped before they are built: an object in a debug line is not dumped for nothing
    const levels = { trace: vscode.LogLevel.Trace, debug: vscode.LogLevel.Debug, info: vscode.LogLevel.Info, warn: vscode.LogLevel.Warning, error: vscode.LogLevel.Error };
    setLogSink({
        enabled: level => logChannel.logLevel !== vscode.LogLevel.Off && logChannel.logLevel <= levels[level],
        trace: message => logChannel.trace(message),
        debug: message => logChannel.debug(message),
        info: message => logChannel.info(message),
        warn: message => logChannel.warn(message),
        error: message => logChannel.error(message),
    });
    context.subscriptions.push(
        logChannel,
        { dispose: () => setLogSink(undefined) },
        vscode.commands.registerCommand('shinobi.showLog', () => logChannel.show())
    );
}
