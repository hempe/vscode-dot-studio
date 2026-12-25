import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { SolutionService } from '../solution/solutionService';
import { PackageSource } from '../../types/nuget';
import { feedHelp } from './feedHelp';
import { matchSource, nugetConfigFiles, readSourceCredential, removeSourceCredentials, SourceCredential } from './nugetCredentials';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import { t } from '../../core/i18n';
import { errorReason } from '../../core/errorReason';
import { NuGetCredentialManager } from './nugetCredentialManager';
import { decryptNuGetPassword } from './dpapi';
import { onNuGetCachesInvalidated } from './nugetCaches';
import { isUnencrypted } from './httpGet';
import { FeedSecrets } from './feedSecrets';

const log = logger('FeedAuth');

/** Where NuGet starts looking for NuGet.Config files: the solution folder, else the workspace */
export function configStartDir(): string {
    const solution = SolutionService.getActiveSolution();
    return solution ? path.dirname(solution.solutionPath) : solutionWorkspaceFolder()?.uri.fsPath ?? process.cwd();
}

/** The value for `Authorization: Basic ...`, as NuGet sends the stored Username and ClearTextPassword */
export function basicAuth(credential: SourceCredential): string | undefined {
    return credential.kind === 'clearText' || credential.kind === 'environment' || credential.kind === 'secretStorage' ? Buffer.from(`${credential.username ?? ''}:${credential.password}`).toString('base64') : undefined;
}

/** One search fires several requests: one message per source and credential and minute */
const REPEAT_AFTER_MS = 60000;
const reported = new Map<string, number>();
let sourcesProvider: () => Promise<PackageSource[]> = async () => [];

/** Tells the reporter how to find the configured sources (PackageBrowseService) */
export function setFeedSources(provider: () => Promise<PackageSource[]>): void {
    sourcesProvider = provider;
}

/** The configured source a request URL belongs to */
export async function sourceForUrl(requestUrl: string): Promise<PackageSource | undefined> {
    return matchSource(requestUrl, await sourcesProvider());
}

/** The http:// sources already told about (once per source until Refresh: every search asks for its credentials) */
const toldNotSent = new Set<string>();
onNuGetCachesInvalidated(() => { toldNotSent.clear(); });

/**
 * The source is `http://` and has credentials: they are not sent unencrypted (not even with allowInsecureConnections, as
 * .NET 9's NuGet refuses http sources with NU1302 unless that is set). Told once per source until Refresh.
 */
export async function reportCredentialsNotSent(source: PackageSource, credential: SourceCredential): Promise<void> {
    const key = `${source.name}|${source.url}`;
    if (toldNotSent.has(key)) {
        return;
    }
    toldNotSent.add(key);
    log.warn(`Credentials for ${source.name} are not sent: its URL is http:// (${source.url})`);
    const message = t('NuGet feed \'{0}\' has credentials, but its URL is http://: they are not sent over an unencrypted connection, also not with allowInsecureConnections. Change the source to the feed\'s https:// URL.', source.name);
    await showNotSent(message, credential);
}

async function showNotSent(message: string, credential: SourceCredential): Promise<void> {
    const openConfig = t('Open NuGet.Config');
    const hasFile = credential.kind === 'clearText' || credential.kind === 'encrypted';
    const choice = await vscode.window.showWarningMessage(message, ...(hasFile ? [openConfig] : []));
    if (choice === openConfig && hasFile) {
        const position = new vscode.Position(credential.line - 1, 0);
        await vscode.window.showTextDocument(vscode.Uri.file(credential.file), { selection: new vscode.Range(position, position) });
    }
}

const plainStatus = (status: number) => status === 401 ? '401 Unauthorized' : status === 403 ? '403 Forbidden' : String(status);

/** A request to a feed came back 401/403: explain once per source and credential what to do */
export async function reportRejectedCredentials(requestUrl: string, status: number): Promise<void> {
    const source = matchSource(requestUrl, await sourcesProvider());
    if (!source) {
        log.warn(`${requestUrl} rejected the request (${status}), but it matches no configured source`);
        return;
    }
    const startDir = configStartDir();
    const credential = readSourceCredential(source.name, startDir);
    if (isUnencrypted(requestUrl) || isUnencrypted(source.url)) {
        // Nothing was sent: no token to renew and no sign-in to offer; the feed's https URL is the way
        if (credential.kind !== 'none') {
            toldNotSent.delete(`${source.name}|${source.url}`);
            await reportCredentialsNotSent(source, credential);
            return;
        }
        const httpKey = `${source.name}|http`;
        const told = reported.get(httpKey);
        if (told !== undefined && Date.now() - told < REPEAT_AFTER_MS) {
            return;
        }
        reported.set(httpKey, Date.now());
        await showNotSent(t('NuGet feed \'{0}\' needs credentials ({1}), but its URL is http://: credentials are not sent over an unencrypted connection, also not with allowInsecureConnections. Change the source to the feed\'s https:// URL.', source.name, plainStatus(status)), credential);
        return;
    }
    const key = `${source.name}|${credential.kind}|${credential.kind === 'clearText' || credential.kind === 'environment' || credential.kind === 'secretStorage' ? credential.password : credential.kind === 'encrypted' ? credential.encrypted : ''}`;
    const last = reported.get(key);
    if (last !== undefined && Date.now() - last < REPEAT_AFTER_MS) {
        return;
    }
    reported.set(key, Date.now());

    const help = feedHelp(source.url);
    const hasFile = credential.kind === 'clearText' || credential.kind === 'encrypted';
    const where = credential.kind === 'environment'
        ? t('Credentials: environment variable {0}', credential.variable)
        : credential.kind === 'secretStorage' ? t('Credentials: VS Code\'s Secret Storage')
        : hasFile ? t('Credentials: {0}', `${credential.file}:${credential.line}`) : '';
    // A token kept in an environment variable is changed there: Enter New Token would replace the reference with the token
    const variables = credential.kind === 'clearText' ? credential.passwordVariables ?? [] : [];
    const names = variables.map(variable => variable.name).join(', ');
    // An encrypted password this user can decrypt (Windows) was sent and rejected, like a ClearTextPassword
    const decrypted = credential.kind === 'encrypted' && await decryptNuGetPassword(credential.encrypted) !== undefined;
    // No usable credentials, and the credential plugins had nothing without prompting: Sign In lets them ask the user
    const canSignIn = (credential.kind === 'none' || (credential.kind === 'encrypted' && !decrypted)) && NuGetCredentialManager.hasCredentialPlugins();
    const message = credential.kind === 'environment'
        ? t('NuGet feed \'{0}\' rejected its credentials ({1}): they come from the environment variable {2}, which NuGet uses before any NuGet.Config. Set it to Username=...;Password=<new token> and restart VS Code.', source.name, plainStatus(status), credential.variable)
        : credential.kind === 'clearText' && variables.some(variable => !variable.set)
            ? t('NuGet feed \'{0}\' rejected its credentials ({1}): the password in {2} comes from the environment variable {3}, which is not set for VS Code. Set it and restart VS Code.', source.name, plainStatus(status), path.basename(credential.file), variables.filter(variable => !variable.set).map(variable => variable.name).join(', '))
            : credential.kind === 'clearText' && variables.length > 0
                ? t('NuGet feed \'{0}\' rejected its credentials ({1}): the password in {2} comes from the environment variable {3}, whose token has probably expired. Set it to a new token and restart VS Code.', source.name, plainStatus(status), path.basename(credential.file), names)
                : credential.kind === 'secretStorage'
                    ? t('NuGet feed \'{0}\' rejected its credentials ({1}): the token kept in VS Code\'s Secret Storage has probably expired.', source.name, plainStatus(status))
                : credential.kind === 'clearText' || (credential.kind === 'encrypted' && decrypted)
                    ? t('NuGet feed \'{0}\' rejected its credentials ({1}): the token in {2} has probably expired.', source.name, plainStatus(status), path.basename(credential.file))
                    : credential.kind === 'encrypted'
                        ? t('NuGet feed \'{0}\' needs credentials ({1}): its password in {2} is encrypted (Windows DPAPI), which only the Windows user who saved it can read. Enter New Token keeps a new one in VS Code\'s Secret Storage.', source.name, plainStatus(status), path.basename(credential.file))
                        : canSignIn
                            ? t('NuGet feed \'{0}\' needs you to sign in ({1}): no NuGet.Config has credentials for it, and the credential provider has no saved sign-in.', source.name, plainStatus(status))
                            : t('NuGet feed \'{0}\' needs credentials ({1}), but no NuGet.Config has any for it.', source.name, plainStatus(status));

    const canEnterToken = credential.kind !== 'environment' && variables.length === 0;
    const signIn = t('Sign In');
    const enterToken = credential.kind === 'none' ? t('Enter Token...') : t('Enter New Token...');
    const openConfig = t('Open NuGet.Config');
    const details = t('What to Do');
    const tokenActions = [...(canSignIn ? [signIn] : []), ...(canEnterToken ? [enterToken] : [])];
    const actions = [...tokenActions, ...(hasFile ? [openConfig] : []), details];
    let choice = await vscode.window.showWarningMessage(message, ...actions);

    if (choice === details) {
        const detail = [
            ...help.steps.map(step => `• ${step}`),
            '',
            where ? where : nugetConfigFiles(startDir).length > 0
                ? t('Checked: {0}', nugetConfigFiles(startDir).join(', '))
                : t('Checked: no NuGet.Config files found'),
            t('Source: {0}', source.url),
        ].join('\n');
        const howTo = help.tokenUrl ? help.provider ? t('Create a Token ({0})', help.provider) : t('Create a Token') : undefined;
        choice = await vscode.window.showWarningMessage(message, { modal: true, detail },
            ...tokenActions, ...(howTo ? [howTo] : []), ...(hasFile ? [openConfig] : []));
        if (howTo && choice === howTo) {
            await vscode.env.openExternal(vscode.Uri.parse(help.tokenUrl!));
            return;
        }
    }
    if (choice === signIn && canSignIn) {
        await signInToFeed(source);
    } else if (choice === openConfig && hasFile) {
        const position = new vscode.Position(credential.line - 1, 0);
        await vscode.window.showTextDocument(vscode.Uri.file(credential.file), { selection: new vscode.Range(position, position) });
    } else if (choice === enterToken && canEnterToken) {
        await enterNewToken(source, credential, help.provider);
    }
}

/** A sign-in message of the credential provider (a device code): shown with a button that copies the code and opens the page */
async function showSignInMessage(message: string): Promise<void> {
    const url = /https?:\/\/[^\s'"<>]+/.exec(message)?.[0]?.replace(/[.,;:)\]]+$/, '');
    if (!url) {
        return;
    }
    const code = /\bcode\s+([A-Z0-9-]{6,})\b/i.exec(message)?.[1];
    const open = code ? t('Copy Code and Open Browser') : t('Open Browser');
    if (await vscode.window.showInformationMessage(message, open) === open) {
        if (code) {
            await vscode.env.clipboard.writeText(code);
        }
        await vscode.env.openExternal(vscode.Uri.parse(url));
    }
}

/** Sign In: lets the credential plugins ask the user (browser, dialog or device code), on the user's request only */
async function signInToFeed(source: PackageSource): Promise<void> {
    const signedIn = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Signing in to \'{0}\'...', source.name), cancellable: true },
        (progress, cancellation) => NuGetCredentialManager.signIn(source, {
            onMessage: text => {
                progress.report({ message: text });
                void showSignInMessage(text);
            },
            cancel: { onCancel: stop => { cancellation.onCancellationRequested(stop); } },
        }));
    if (signedIn) {
        vscode.window.showInformationMessage(t('Signed in to \'{0}\'. Search or install again.', source.name));
    } else {
        vscode.window.showWarningMessage(t('The credential provider did not sign in to \'{0}\'. Enter a token, or run dotnet restore --interactive in a terminal.', source.name));
    }
}

/** Whether the file lies in an open workspace folder or a git checkout (where a token could get committed) */
export function isInWorkspace(file: string): boolean {
    const dir = path.dirname(file);
    if ((vscode.workspace.workspaceFolders ?? []).some(folder => {
        const relative = path.relative(folder.uri.fsPath, file);
        return !relative.startsWith('..') && !path.isAbsolute(relative);
    })) {
        return true;
    }
    for (let current = dir; ; current = path.dirname(current)) {
        if (fs.existsSync(path.join(current, '.git'))) {
            return true;
        }
        if (path.dirname(current) === current) {
            return false;
        }
    }
}

/**
 * Asks for a token (and user name) and keeps it in VS Code's Secret Storage (#160), never in a NuGet.Config: `dotnet` started from
 * VS Code gets it as `NuGetPackageSourceCredentials_<name>`. The source's old ClearTextPassword is taken out of its file only when the
 * user says so.
 */
async function enterNewToken(source: PackageSource, credential: Exclude<SourceCredential, { kind: 'environment' }>, provider: string | undefined): Promise<void> {
    const username = await vscode.window.showInputBox({
        prompt: provider === 'Azure DevOps' ? t("User name for '{0}' (any non-empty name works for Azure DevOps)", source.name) : t("User name for '{0}'", source.name),
        value: credential.kind !== 'none' ? credential.username ?? '' : provider === 'Azure DevOps' ? 'token' : '',
        ignoreFocusOut: true,
        validateInput: value => value.trim() ? undefined : t('Enter a user name'),
    });
    if (!username) {
        return;
    }
    const token = await vscode.window.showInputBox({ prompt: t("Token or password for '{0}'", source.name), password: true, ignoreFocusOut: true });
    if (!token) {
        return;
    }
    try {
        await FeedSecrets.store({ url: source.url, name: source.name, username: username.trim(), password: token });
    } catch (error) {
        log.error('Saving the token failed:', error);
        vscode.window.showErrorMessage(t('Could not save the token for \'{0}\' in VS Code\'s Secret Storage: {1}', source.name, errorReason(error)));
        return;
    }
    // A name defined with another URL in another NuGet.Config gets no variable: the token would go to that feed too
    if (!FeedSecrets.handsOut(source.name)) {
        vscode.window.showWarningMessage(t('Saved the token for \'{0}\' in VS Code\'s Secret Storage, but a NuGet.Config of the solution gives \'{0}\' another URL: dotnet does not get the token until the source has one URL.', source.name));
        return;
    }
    if (credential.kind === 'clearText' && !credential.passwordVariables?.length) {
        const remove = t('Remove It from NuGet.Config');
        const choice = await vscode.window.showInformationMessage(
            t('Saved the token for \'{0}\' in VS Code\'s Secret Storage. {1} still has the old password in clear text.', source.name, credential.file), remove);
        if (choice === remove) {
            await removeClearText(credential.file, source.name);
        }
        return;
    }
    vscode.window.showInformationMessage(t('Saved the token for \'{0}\' in VS Code\'s Secret Storage. Search or install again.', source.name));
}

/** Takes a source's credentials out of a NuGet.Config (they are in Secret Storage now); false when the file could not be written */
export async function removeClearText(file: string, sourceName: string): Promise<boolean> {
    try {
        const content = await fs.promises.readFile(file, 'utf8');
        const edited = removeSourceCredentials(content, sourceName);
        if (edited !== content) {
            await fs.promises.writeFile(file, edited);
        }
        return true;
    } catch (error) {
        log.error(`Removing the credentials of ${sourceName} from ${file} failed:`, error);
        vscode.window.showErrorMessage(t('Could not remove the password from {0}: {1}', file, errorReason(error)));
        return false;
    }
}

/** `dotnet add package`/restore output with a 401/403 from a feed: report the feeds it names */
export async function reportRejectedInOutput(output: string): Promise<void> {
    const status = /\b403\b|Forbidden/i.test(output) ? 403 : /\b401\b|Unauthorized/i.test(output) ? 401 : undefined;
    if (!status) {
        return;
    }
    const urls = [...new Set(output.match(/https?:\/\/[^\s'"<>]+/g) ?? [])];
    for (const url of urls) {
        await reportRejectedCredentials(url.replace(/[.,;:)\]]+$/, ''), status);
    }
}

/**
 * The NU1301 errors ("Unable to load the service index for source <url>" with the feed's status) of a restore, from the `logs` of its
 * `project.assets.json`. NuGet writes them there whole; the build's output splits them over lines (dotnet's terminal logger), which the
 * task's problem matcher cannot read.
 */
export function restoreFeedErrors(assetsJson: string): string[] {
    try {
        const logs: unknown = JSON.parse(assetsJson)?.logs;
        return Array.isArray(logs)
            ? logs.filter(entry => entry?.code === 'NU1301' && typeof entry.message === 'string').map(entry => entry.message as string)
            : [];
    } catch {
        return [];
    }
}

/**
 * A build failed (F5's too): when the restore of one of the projects was refused by a feed (401/403), the message with Enter Token...,
 * as the NuGet manager shows it. Read from each project's `obj/project.assets.json`, which the restore has written before the build
 * ended.
 */
export async function reportRejectedAfterFailedBuild(projectPaths: readonly string[]): Promise<void> {
    const messages = new Set<string>();
    for (const projectPath of projectPaths) {
        try {
            const text = await fs.promises.readFile(path.join(path.dirname(projectPath), 'obj', 'project.assets.json'), 'utf8');
            restoreFeedErrors(text).forEach(message => messages.add(message));
        } catch {
            // not restored (yet), or elsewhere (BaseIntermediateOutputPath)
        }
    }
    for (const message of messages) {
        await reportRejectedInOutput(message);
    }
}
