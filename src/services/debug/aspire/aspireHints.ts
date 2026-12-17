import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { CSHARP_EXTENSIONS } from '../../shared/csharpExtensionCheck';
import { findAspireCli, InstalledExtensions, isAspireAppHostFile, needsAspireCli, suggestsAspireExtension } from './aspireAppHost';

const log = logger('AspireHints');

/** Microsoft's Aspire extension (MIT; runs the AppHost through the Aspire CLI and attaches the C# debugger to every service) */
export const ASPIRE_EXTENSION = 'microsoft-aspire.aspire-vscode';
const DISMISSED_KEY = 'shinobi.aspire.extensionHintDismissed';
const INSTALL_PAGE = 'https://get.aspire.dev';

let globalState: vscode.Memento | undefined;
/** What was shown in this window session: `cli:<project>`, `cli-build:<project>`, `extension` */
const shown = new Set<string>();

/** Needs the extension's global state ("Don't Ask Again"); until it is called no hint is shown */
export function initAspireHints(context: vscode.ExtensionContext): void {
    globalState = context.globalState;
}

export function installedExtensions(): InstalledExtensions {
    return {
        microsoftCSharp: vscode.extensions.getExtension(CSHARP_EXTENSIONS.microsoft) !== undefined,
        aspireExtension: vscode.extensions.getExtension(ASPIRE_EXTENSION) !== undefined,
    };
}

/** The official install command of the Aspire CLI (https://aspire.dev/get-started/install-cli/) */
export function aspireInstallCommand(platform: NodeJS.Platform): string {
    return platform === 'win32'
        ? 'irm https://aspire.dev/install.ps1 | iex'
        : 'curl -sSL https://aspire.dev/install.sh | bash';
}

export const copyCommandLabel = () => t('Copy Install Command');
export const installLabel = () => t('Install');

const cliMissing = (projectPath: string) => needsAspireCli(projectPath) && !findAspireCli(process.env, process.platform);

async function showMissingCli(projectPath: string): Promise<void> {
    const command = aspireInstallCommand(process.platform);
    const copy = copyCommandLabel();
    const open = t('Open get.aspire.dev');
    const choice = await vscode.window.showWarningMessage(
        t('{0} is an Aspire AppHost and builds only with the Aspire CLI, which is not on PATH. Install it with {1} and restart the editor.',
            path.basename(projectPath, path.extname(projectPath)), command),
        copy, open);
    if (choice === copy) {
        await vscode.env.clipboard.writeText(command);
    } else if (choice === open) {
        await vscode.env.openExternal(vscode.Uri.parse(INSTALL_PAGE));
    }
}

async function suggestAspireExtension(projectPath: string): Promise<void> {
    const install = installLabel();
    const dontAsk = t("Don't Ask Again");
    const choice = await vscode.window.showInformationMessage(
        t("Install Microsoft's Aspire extension to debug the services of {0} as well: F5 then stops at breakpoints in every project the AppHost starts.",
            path.basename(projectPath, path.extname(projectPath))),
        install, t('Not Now'), dontAsk);
    if (choice === install) {
        await vscode.commands.executeCommand('workbench.extensions.installExtension', ASPIRE_EXTENSION);
    } else if (choice === dontAsk) {
        await globalState?.update(DISMISSED_KEY, true);
    }
}

/** Shows a hint once per window session under `key`; returns at once */
function once(key: string, show: () => Promise<void>): void {
    if (shown.has(key)) {
        return;
    }
    shown.add(key);
    void show().catch(error => log.error('Hint failed:', error));
}

/**
 * Set as Startup Project on an AppHost: a missing Aspire CLI (the AppHost would not build), and with only Microsoft's C#
 * extension the suggestion of the Aspire extension (F5 debugs the services with it). Returns at once.
 */
export function showAppHostHints(projectPath: string): void {
    if (!globalState || !isAspireAppHostFile(projectPath)) {
        return;
    }
    if (cliMissing(projectPath)) {
        once(`cli:${projectPath}`, () => showMissingCli(projectPath));
    }
    if (suggestsAspireExtension(installedExtensions(), globalState.get<boolean>(DISMISSED_KEY) === true)) {
        once('extension', () => suggestAspireExtension(projectPath));
    }
}

/** The startup project's build failed: when it is an AppHost without the Aspire CLI (ASPIRE009), says what to install. Returns at once. */
export function showMissingCliAfterFailedBuild(projectPath: string): void {
    if (globalState && cliMissing(projectPath)) {
        once(`cli-build:${projectPath}`, () => showMissingCli(projectPath));
    }
}
