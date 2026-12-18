import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { NamespaceService } from './namespaceService';
import { t } from '../../core/i18n';
import { hasCSharpExtension } from '../shared/csharpExtensionCheck';

const log = logger('NamespaceAfterMove');

/** A moved C# file whose namespace does not match its new folder */
export interface NamespaceChange {
    readonly filePath: string;
    readonly currentNamespace: string;
    readonly expectedNamespace: string;
    /** Moved with its folder (a folder moved or renamed), not as a file of its own */
    readonly inMovedFolder?: boolean;
}

/**
 * The C# files now at `movedPaths` (a file itself, every `.cs` file under a folder) whose namespace does not match
 * their new place. Files without a namespace (the global one) are left out: there is nothing to rename.
 */
export async function namespaceChangesAfterMove(movedPaths: readonly string[]): Promise<NamespaceChange[]> {
    const files: Array<{ filePath: string; inMovedFolder: boolean }> = [];
    for (const moved of movedPaths) {
        const stat = await fs.promises.stat(moved).catch(() => undefined);
        if (stat?.isDirectory()) {
            files.push(...(await NamespaceService.getCSharpFilesInDirectory(moved)).map(filePath => ({ filePath, inMovedFolder: true })));
        } else if (stat?.isFile() && moved.endsWith('.cs')) {
            files.push({ filePath: moved, inMovedFolder: false });
        }
    }
    const changes: NamespaceChange[] = [];
    for (const { filePath, inMovedFolder } of files) {
        const analysis = await NamespaceService.analyzeNamespaceChanges(filePath);
        if (analysis.needsUpdate && analysis.currentNamespace && analysis.expectedNamespace) {
            changes.push({ filePath, currentNamespace: analysis.currentNamespace, expectedNamespace: analysis.expectedNamespace, inMovedFolder });
        }
    }
    return changes;
}

/**
 * How long the language server gets, from the user's answer, to learn of the moved files: it sees a move through its
 * file watcher a few seconds later, and until then offers no "Change namespace" fix for the files at their new place.
 * One deadline for the whole move, so a server that offers no fix at all costs this once, not once per file.
 */
const SERVER_CATCH_UP_MS = 30000;

/**
 * The C# language server reloads a project when a source file is added, but a moved or renamed folder reaches it as one
 * event for the folder, which it ignores: until the project reloads it has the files at their new place in Miscellaneous
 * Files and offers no "Change namespace" fix for them (only the declarations would change, not the files that use them).
 * Touching the project files (their time, not their text) makes it reload them.
 */
async function letServerSeeMovedFolders(changes: readonly NamespaceChange[]): Promise<void> {
    // Only a help for the server: the update goes on whatever happens here
    try {
        if (!hasCSharpExtension()) {
            return;
        }
        const projects = new Set<string>();
        for (const change of changes.filter(c => c.inMovedFolder)) {
            const project = await NamespaceService.findProjectForFile(change.filePath);
            if (project) {
                projects.add(project.path);
            }
        }
        const now = new Date();
        for (const project of projects) {
            await fs.promises.utimes(project, now, now);
        }
    } catch (error) {
        log.warn('Could not have the language server reload the projects of the moved files:', error);
    }
}

const fileQuestion = (operation: string, change: NamespaceChange) =>
    t('{0}: Update namespace in \'{1}\'?\n\nFrom: {2}\nTo: {3}',
        operation, path.basename(change.filePath), change.currentNamespace, change.expectedNamespace);

/**
 * One question for the whole move: Update All, Review Each or Skip; a single file gets the single-file question.
 * Nothing changes without the user's choice.
 */
export async function offerNamespaceUpdates(changes: readonly NamespaceChange[], operation: string): Promise<void> {
    if (changes.length === 0) {
        return;
    }
    try {
        await offerOrUpdate(changes, operation);
    } finally {
        const declarationOnly = NamespaceService.takeDeclarationOnly();
        if (declarationOnly.length > 0) {
            vscode.window.showWarningMessage(t('The namespace was changed in {0} file(s), but the files that use them were not updated: the C# language server\'s "Change namespace" action was not available (it needs the C# extension with the project loaded, see Sync Namespaces). Build to find the references.', declarationOnly.length));
        }
    }
}

async function offerOrUpdate(changes: readonly NamespaceChange[], operation: string): Promise<void> {
    if (changes.length === 1) {
        const [change] = changes;
        const choice = await vscode.window.showInformationMessage(fileQuestion(operation, change), { modal: true }, t('Update Namespace'), t('Skip'));
        if (choice === t('Update Namespace')) {
            await letServerSeeMovedFolders(changes);
        }
        if (choice === t('Update Namespace')
            && !await NamespaceService.updateNamespaceViaRename(change.filePath, change.currentNamespace, change.expectedNamespace, Date.now() + SERVER_CATCH_UP_MS)) {
            vscode.window.showWarningMessage(t('Failed to update namespace in \'{0}\'', path.basename(change.filePath)));
        }
        return;
    }
    const choice = await vscode.window.showInformationMessage(
        t('{0}: {1} C# files have a namespace that does not match their new folder. Update them?', operation, changes.length),
        { modal: true }, t('Update All'), t('Review Each'), t('Skip'));
    if (choice !== t('Update All') && choice !== t('Review Each')) {
        return;
    }
    await letServerSeeMovedFolders(changes);
    let updated = 0;
    let skipped = 0;
    const waitUntil = Date.now() + SERVER_CATCH_UP_MS;
    for (const change of changes) {
        if (choice === t('Review Each')) {
            const answer = await vscode.window.showInformationMessage(fileQuestion(operation, change), t('Update'), t('Skip'), t('Skip All Remaining'));
            if (answer === t('Skip All Remaining')) {
                skipped = changes.length - updated;
                break;
            }
            if (answer !== t('Update')) {
                skipped++;
                continue;
            }
        }
        if (await NamespaceService.updateNamespaceViaRename(change.filePath, change.currentNamespace, change.expectedNamespace, waitUntil)) {
            updated++;
        } else {
            log.warn(`Failed to update namespace in ${change.filePath}`);
            skipped++;
        }
    }
    vscode.window.showInformationMessage(skipped > 0
        ? t('Namespace updates: updated {0} file(s), skipped {1}', updated, skipped)
        : t('Namespace updates: updated {0} file(s)', updated));
}

/** After a move (not a copy): finds what needs a new namespace and asks once */
export async function updateNamespacesAfterMove(movedPaths: readonly string[], operation: string): Promise<void> {
    try {
        await offerNamespaceUpdates(await namespaceChangesAfterMove(movedPaths), operation);
    } catch (error) {
        log.error('Namespace update after a move failed:', error);
    }
}
