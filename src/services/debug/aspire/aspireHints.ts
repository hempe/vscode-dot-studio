import * as vscode from 'vscode';
import * as os from 'os';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { CSHARP_EXTENSIONS } from '../../shared/csharpExtensionCheck';
import { ensureTool } from '../../tools/toolInstallOffer';
import { aspireAppHostVersion, findAspireCli, globalAspireCli, InstalledExtensions, isAspireAppHostFile, needsAspireCli, pathWith, suggestsAspireExtension } from './aspireAppHost';

const log = logger('AspireHints');

/** Microsoft's Aspire extension (MIT; runs the AppHost through the Aspire CLI and attaches the C# debugger to every service) */
export const ASPIRE_EXTENSION = 'microsoft-aspire.aspire-vscode';
const DISMISSED_KEY = 'shinobi.aspire.extensionHintDismissed';

let globalState: vscode.Memento | undefined;
let environment: vscode.GlobalEnvironmentVariableCollection | undefined;
/** What was shown in this window session: `cli:<project>`, `cli-build:<project>`, `extension` */
const shown = new Set<string>();

/** Needs the extension's global state ("Don't Ask Again"); until it is called no hint is shown */
export function initAspireHints(context: vscode.ExtensionContext): void {
    globalState = context.globalState;
    environment = context.environmentVariableCollection;
    // Set again on every start, while the folder is not on PATH; not kept once it is (or the tool is gone)
    environment.persistent = false;
    exposeGlobalAspireCli();
}

/**
 * Puts the folder of a global Aspire CLI (`dotnet tool install -g Aspire.Cli`) onto PATH when it is not there: for this window's
 * processes and, through the environment variable collection, its terminals and tasks (the AppHost's build looks for `aspire` on
 * PATH). The .NET SDK adds that folder to PATH for new sessions only, so VS Code started before the first global tool lacks it.
 */
function exposeGlobalAspireCli(): void {
    const cli = globalAspireCli(process.env, process.platform, os.homedir());
    const dir = cli && path.dirname(cli);
    const withDir = dir && pathWith(process.env.PATH ?? '', dir, process.platform);
    if (dir && withDir) {
        process.env.PATH = withDir;
        environment?.prepend('PATH', `${dir}${path.delimiter}`);
        log.info(`The Aspire CLI's folder ${dir} put on PATH`);
    }
}

export function installedExtensions(): InstalledExtensions {
    return {
        microsoftCSharp: vscode.extensions.getExtension(CSHARP_EXTENSIONS.microsoft) !== undefined,
        aspireExtension: vscode.extensions.getExtension(ASPIRE_EXTENSION) !== undefined,
    };
}

export const installLabel = () => t('Install');

const cliMissing = (projectPath: string) => needsAspireCli(projectPath) && !findAspireCli(process.env, process.platform);

/**
 * Offers the Aspire CLI as a global .NET tool, in the AppHost's Aspire version: the build looks for `aspire` on PATH, which a local
 * tool (dotnet-tools.json) does not put there (checked 2026-12-20 with Aspire 17.0.2: ASPIRE009 with a local tool, also with
 * AspireCliInvocationMode=Dnx where the SDK has no `dnx`). After the install its folder goes onto PATH and the build works.
 */
async function offerCliInstall(projectPath: string): Promise<void> {
    const name = path.basename(projectPath, path.extname(projectPath));
    const version = aspireAppHostVersion(projectPath);
    const scope = await ensureTool({
        packageId: 'Aspire.Cli',
        cwd: path.dirname(projectPath),
        scopes: ['global'],
        version,
        question: version
            ? t("{0} is an Aspire AppHost and builds only with the Aspire CLI, which is not installed. Install it as a global .NET tool (dotnet tool install -g Aspire.Cli --version {1})? Microsoft's install script is on get.aspire.dev.", name, version)
            : t("{0} is an Aspire AppHost and builds only with the Aspire CLI, which is not installed. Install it as a global .NET tool (dotnet tool install -g Aspire.Cli)? Microsoft's install script is on get.aspire.dev.", name),
    });
    if (scope) {
        exposeGlobalAspireCli();
        void vscode.window.showInformationMessage(t('The Aspire CLI is installed as a global .NET tool; {0} builds with it now.', name));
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
        once(`cli:${projectPath}`, () => offerCliInstall(projectPath));
    }
    if (suggestsAspireExtension(installedExtensions(), globalState.get<boolean>(DISMISSED_KEY) === true)) {
        once('extension', () => suggestAspireExtension(projectPath));
    }
}

/** The startup project's build failed: when it is an AppHost without the Aspire CLI (ASPIRE009), says what to install. Returns at once. */
export function showMissingCliAfterFailedBuild(projectPath: string): void {
    if (globalState && cliMissing(projectPath)) {
        once(`cli-build:${projectPath}`, () => offerCliInstall(projectPath));
    }
}
