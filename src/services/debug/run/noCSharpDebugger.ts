import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import {
    hasCSharpExtension, recommendedCSharpExtension, RESHARPER_EXTENSION, turnedOffCSharpExtension,
} from '../../shared/csharpExtensionCheck';
import { refusedAsStartup } from '../notStartable';
import { RUN_DEBUG_TYPE } from './runWithoutDebugger';

const log = logger('NoCSharpDebugger');

/**
 * F5 and Ctrl+F5 without a C# extension (none installed, or the installed one turned off), whose debugger the `coreclr` configurations
 * need. VS Code itself would only say "Configured debug type 'coreclr' is not supported". F5 says which extension is missing and offers
 * it (Install, or Show for one that is turned off: its page has Enable); Ctrl+F5 runs the program without a debugger (`dotnet-run`,
 * as with netcoredbg), which needs no C# extension. Resolved before the variables are substituted: VS Code rejects a debug type without
 * a debugger right after that step. ReSharper for VS Code brings a `coreclr` debugger of its own: left to it.
 */
export class NoCSharpDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
    constructor(private readonly globalStorage: vscode.Uri | undefined) { }

    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration | undefined {
        if (config.request !== 'launch' || hasCSharpExtension() || vscode.extensions.getExtension(RESHARPER_EXTENSION)) {
            return config;
        }
        // A startup project that cannot start (a class library): Visual Studio's message from NotStartableStartupProvider, which runs after
        // the providers of the debug type; a C# extension would not start it either
        if (refusedAsStartup(config)) {
            return config;
        }
        if (config.noDebug) {
            return { ...config, type: RUN_DEBUG_TYPE };
        }
        void this.explain();
        return undefined;
    }

    private async explain(): Promise<void> {
        const turnedOff = turnedOffCSharpExtension(this.globalStorage && path.dirname(this.globalStorage.fsPath));
        log.info(`F5 without a C# extension${turnedOff ? ` (${turnedOff.id} is ${turnedOff.known ? 'turned off' : 'in another profile, or turned off in this one'})` : ''}`);
        if (turnedOff) {
            const show = t('Show {0}', turnedOff.id);
            const choice = await vscode.window.showWarningMessage(
                turnedOff.known
                    ? t('F5 debugs with the debugger of the C# extension: {0} is installed but turned off. Ctrl+F5 runs the project without it.', turnedOff.id)
                    : t('F5 debugs with the debugger of the C# extension: {0} is not turned on in this VS Code profile, its page installs or enables it. Ctrl+F5 runs the project without it.', turnedOff.id),
                { modal: true }, show);
            if (choice === show) {
                await vscode.commands.executeCommand('extension.open', turnedOff.id);
            }
            return;
        }
        const id = recommendedCSharpExtension();
        const install = t('Install {0}', id);
        const choice = await vscode.window.showWarningMessage(
            t('F5 debugs with the debugger of a C# extension, and none is installed. Install {0}? Ctrl+F5 runs the project without it.', id),
            { modal: true }, install);
        if (choice === install) {
            await vscode.commands.executeCommand('workbench.extensions.installExtension', id);
        }
    }
}
