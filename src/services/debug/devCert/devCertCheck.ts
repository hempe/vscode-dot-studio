import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { DevCertStatus, parseDevCertStatus, shouldCheck } from './devCertStatus';
import { t } from '../../../core/i18n';
import { readLaunchProfiles } from '../launch/launchProfiles';

const log = logger('DevCert');

const DISMISSED_KEY = 'shinobi.devCert.dismissed';
const CHECK_TIMEOUT = 15000;
const DEV_CERTS_DOCS = 'https://learn.microsoft.com/dotnet/core/tools/dotnet-dev-certs';

/** The terminal that trusts the certificate, recognized by its name when it closes */
const terminalName = () => t('HTTPS certificate');

let globalState: vscode.Memento | undefined;
/** The check of this window session: set when it starts, cleared when the user chose Trust */
let session: Promise<DevCertStatus | undefined> | undefined;

/** Needs the extension's global state ("Don't Ask Again"); until it is called nothing is checked */
export function initDevCertCheck(context: vscode.ExtensionContext): void {
    globalState = context.globalState;
    context.subscriptions.push(vscode.window.onDidCloseTerminal(terminal => {
        if (terminal.name === terminalName()) {
            session = undefined;
        }
    }));
}

function readStatus(): Promise<DevCertStatus> {
    return new Promise((resolve, reject) => {
        execFile('dotnet', ['dev-certs', 'https', '--check-trust-machine-readable'],
            { timeout: CHECK_TIMEOUT, maxBuffer: 1024 * 1024, windowsHide: true },
            (error, stdout) => {
                const status = error ? undefined : parseDevCertStatus(stdout);
                return status ? resolve(status) : reject(error ?? new Error(`Unexpected output: ${stdout.slice(0, 200)}`));
            });
    });
}

/** A sentence of its own, added to the messages on Linux */
const withLinuxNote = (text: string) => process.platform === 'linux'
    ? `${text} ${t('Trusting is only partial on Linux, browsers need manual steps: {0}', DEV_CERTS_DOCS)}`
    : text;

function message(status: DevCertStatus): string {
    return withLinuxNote(status.state === 'none'
        ? t('There is no HTTPS development certificate: trusting one creates it, https://localhost shows a certificate warning in the browser until then.')
        : t('The HTTPS development certificate is not trusted: https://localhost will show a certificate warning in the browser.'));
}

/** Runs `dotnet dev-certs https --trust` in a visible terminal; the next start checks the certificate again */
function runTrust(): void {
    const terminal = vscode.window.createTerminal(terminalName());
    terminal.show();
    terminal.sendText('dotnet dev-certs https --trust');
    session = undefined;
}

async function prompt(status: DevCertStatus): Promise<void> {
    const trust = t('Trust Certificate');
    const dontAsk = t("Don't Ask Again");
    const choice = await vscode.window.showWarningMessage(message(status), trust, t('Not Now'), dontAsk);
    if (choice === trust) {
        runTrust();
    } else if (choice === dontAsk) {
        await globalState?.update(DISMISSED_KEY, true);
    }
}

async function checkAndPrompt(): Promise<DevCertStatus | undefined> {
    try {
        const status = await readStatus();
        log.info(`HTTPS development certificate: ${status.state}`);
        if (status.state === 'none' || status.state === 'untrusted') {
            // Not awaited: the check is done, the user's answer is not part of it
            void prompt(status).catch(error => log.error('Prompt failed:', error));
        }
        return status;
    } catch (error) {
        log.warn('Checking the HTTPS development certificate failed:', error);
        return undefined;
    }
}

/**
 * Called by every way of starting a project with its launch profiles: when one has an https:// applicationUrl, the
 * certificate is checked once per window session. Returns at once, the start never waits for the check.
 */
export function checkDevCertificateBeforeStart(profiles: ReadonlyArray<{ applicationUrl?: string } | undefined>): void {
    if (!globalState) {
        return;
    }
    const enabled = vscode.workspace.getConfiguration('shinobi.debug').get<boolean>('checkDevCertificate', true)
        && !globalState.get<boolean>(DISMISSED_KEY);
    if (profiles.some(profile => shouldCheck(profile, enabled, session !== undefined))) {
        session = checkAndPrompt();
    }
}

/**
 * F5 and every other start through a launch configuration (VS Code's Start Debugging, the Run view, the Solution Explorer's Start
 * Debugging): a `coreclr` launch whose `launchSettingsProfile` has an https:// applicationUrl is checked like the starts above (#50).
 * Resolved before the variables are substituted, so it runs ahead of the providers that change the configuration's type.
 */
export class DevCertDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
    resolveDebugConfiguration(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        if (config.request === 'launch' && typeof config.launchSettingsProfile === 'string' && typeof config.cwd === 'string') {
            const projectDir = resolveCwd(config.cwd, folder);
            if (projectDir) {
                checkDevCertificateBeforeStart([readLaunchProfiles(projectDir).find(profile => profile.name === config.launchSettingsProfile)]);
            }
        }
        return config;
    }
}

/**
 * The folder a launch configuration's `cwd` names, with the workspace folder variables VS Code substitutes later
 * (`${workspaceFolder}`, `${workspaceFolder:Name}`, `${fileWorkspaceFolder}`) and a relative path taken from the workspace
 * folder. Undefined when a variable has no value here.
 */
function resolveCwd(cwd: string, folder: vscode.WorkspaceFolder | undefined): string | undefined {
    const editor = vscode.window.activeTextEditor;
    const fileFolder = editor ? vscode.workspace.getWorkspaceFolder(editor.document.uri) : undefined;
    let unresolved = false;
    const resolved = cwd.replace(/\$\{(workspaceFolder|fileWorkspaceFolder)(?::([^}]+))?\}/g, (_match, variable: string, name?: string) => {
        const named = name !== undefined ? vscode.workspace.workspaceFolders?.find(candidate => candidate.name === name)
            : variable === 'fileWorkspaceFolder' ? fileFolder
            : folder;
        unresolved ||= !named;
        return named?.uri.fsPath ?? '';
    });
    if (unresolved) {
        return undefined;
    }
    return path.isAbsolute(resolved) ? resolved : folder ? path.resolve(folder.uri.fsPath, resolved) : undefined;
}

/** "Trust HTTPS Development Certificate": trusts on demand, even when the setting or Don't Ask Again silences the start check */
export async function trustDevCertificate(): Promise<void> {
    let status: DevCertStatus;
    try {
        status = await readStatus();
    } catch (error) {
        log.warn('Checking the HTTPS development certificate failed:', error);
        runTrust();
        return;
    }
    if (status.state === 'trusted') {
        vscode.window.showInformationMessage(t('The HTTPS development certificate is trusted.'));
    } else if (status.state === 'partial') {
        vscode.window.showInformationMessage(withLinuxNote(t('The HTTPS development certificate is trusted by some stores only (partial).')));
    } else {
        runTrust();
    }
}
