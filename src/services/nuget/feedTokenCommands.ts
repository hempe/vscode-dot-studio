import * as vscode from 'vscode';
import * as fs from 'fs';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { configStartDir, removeClearText } from './feedAuth';
import { configuredSourcesSync } from './configSources';
import { FeedSecrets } from './feedSecrets';
import { isUnencrypted } from './httpGet';
import { ClearTextPassword, clearTextPasswords, nugetConfigFiles } from './nugetCredentials';
import { invalidateNuGetCaches } from './nugetCaches';

const log = logger('FeedTokens');

/** A clear-text password that can move: its source has a feed URL (not http:// to another machine) */
export interface MovablePassword extends ClearTextPassword {
    readonly url: string;
}

/**
 * The ClearTextPasswords of the NuGet.Config files NuGet reads for `startDir` (closest first, the user config last) whose source is a feed
 * the configs name, over https:// or to this machine: tokens, not `%NAME%` references
 */
export function movablePasswords(startDir: string): MovablePassword[] {
    const sources = configuredSourcesSync(startDir);
    return nugetConfigFiles(startDir).flatMap(file => {
        let content: string;
        try {
            content = fs.readFileSync(file, 'utf8');
        } catch {
            return [];
        }
        return clearTextPasswords(file, content).flatMap(entry => {
            const source = sources.find(candidate => candidate.name.toLowerCase() === entry.sourceName.toLowerCase());
            return source && !source.isLocal && !isUnencrypted(source.url) ? [{ ...entry, url: source.url }] : [];
        });
    });
}

/**
 * .NET: Move NuGet Feed Passwords to Secret Storage... (#160): the user picks the clear-text passwords of the solution's NuGet.Configs;
 * each goes to VS Code's Secret Storage and then out of its file. Nothing moves without this command.
 */
export async function moveTokensToSecretStorage(): Promise<void> {
    const found = movablePasswords(configStartDir());
    if (found.length === 0) {
        void vscode.window.showInformationMessage(t('No NuGet.Config of this solution has a feed password in clear text.'));
        return;
    }
    const picked = await vscode.window.showQuickPick(
        found.map(entry => ({ label: entry.sourceName, description: entry.url, detail: `${entry.file}:${entry.line}`, picked: true, entry })),
        { canPickMany: true, ignoreFocusOut: true, title: t('Move NuGet Feed Passwords to Secret Storage'), placeHolder: t('The passwords to take out of NuGet.Config and keep in VS Code\'s Secret Storage') });
    if (!picked || picked.length === 0) {
        return;
    }
    let moved = 0;
    const kept: string[] = [];
    // The closest file's password is the one NuGet uses: that one is stored for the source
    const stored = new Set<string>();
    for (const { entry } of picked) {
        const key = entry.sourceName.toLowerCase();
        if (!stored.has(key)) {
            await FeedSecrets.store({ url: entry.url, name: entry.sourceName, username: entry.username, password: entry.password });
            stored.add(key);
        }
        // A name that another config gives another URL gets no variable: its password stays in the file, or restore would lose it
        if (!FeedSecrets.handsOut(entry.sourceName)) {
            kept.push(entry.sourceName);
            continue;
        }
        if (await removeClearText(entry.file, entry.sourceName)) {
            moved++;
        }
    }
    log.info(`Moved ${moved} feed password(s) to Secret Storage`);
    await invalidateNuGetCaches();
    if (kept.length > 0) {
        void vscode.window.showWarningMessage(t('Left in NuGet.Config: {0}. Another NuGet.Config of the solution gives that source another URL, so dotnet would not get the token from Secret Storage.', [...new Set(kept)].join(', ')));
    }
    if (moved > 0) {
        void vscode.window.showInformationMessage(t(moved === 1 ? 'Moved {0} password to VS Code\'s Secret Storage. Restore and build started from VS Code get it; a terminal outside VS Code does not.' : 'Moved {0} passwords to VS Code\'s Secret Storage. Restore and build started from VS Code get them; a terminal outside VS Code does not.', moved));
    }
}

/** .NET: Remove NuGet Feed Tokens from Secret Storage... (#160): the stored tokens, to forget the picked ones */
export async function forgetFeedTokens(): Promise<void> {
    const stored = FeedSecrets.list();
    if (stored.length === 0) {
        void vscode.window.showInformationMessage(t('VS Code\'s Secret Storage has no NuGet feed tokens.'));
        return;
    }
    const picked = await vscode.window.showQuickPick(
        stored.map(credential => ({ label: credential.name, description: credential.url, detail: t('User name: {0}', credential.username), url: credential.url })),
        { canPickMany: true, ignoreFocusOut: true, title: t('Remove NuGet Feed Tokens from Secret Storage') });
    if (!picked || picked.length === 0) {
        return;
    }
    await FeedSecrets.forget(picked.map(item => item.url));
    await invalidateNuGetCaches();
    void vscode.window.showInformationMessage(t(picked.length === 1 ? 'Removed {0} token from VS Code\'s Secret Storage.' : 'Removed {0} tokens from VS Code\'s Secret Storage.', picked.length));
}
