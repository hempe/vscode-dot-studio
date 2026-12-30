import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { errorReason } from '../../core/errorReason';
import * as features from '../../features/loaders';
import { CSharpServer, RefactoringRefusedError, ServerExtensionIncompatibleError } from '../refactoring/csharpServer';
import type { UnusedReferenceRow } from '../../types/unusedReferences';
import { unusedReferenceRows, UnusedReferencesResult } from './unusedReferences';

const log = logger('RemoveUnusedReferences');

const HANDLER = 'Shinobi.Refactorings.UnusedReferencesHandler';
const SOURCE = { '.csproj': '.cs', '.vbproj': '.vb' } as Record<string, string | undefined>;
const SKIPPED = new Set(['bin', 'obj', 'node_modules', '.git', '.vs']);

/**
 * A source file of the project, for the language server to find the project by (our handlers are messages about a document): the
 * first one found breadth first under the project folder, outside bin/obj and folders of other projects
 */
export function sourceFileOf(projectPath: string): string | undefined {
    const extension = SOURCE[path.extname(projectPath).toLowerCase()];
    if (!extension) {
        return undefined;
    }
    const pending = [path.dirname(projectPath)];
    while (pending.length > 0) {
        const folder = pending.shift()!;
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(folder, { withFileTypes: true });
        } catch {
            continue;
        }
        if (folder !== path.dirname(projectPath) && entries.some(entry => entry.isFile() && /\.(cs|vb|fs)proj$/i.test(entry.name))) {
            continue;
        }
        const file = entries.filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith(extension)).map(entry => entry.name).sort()[0];
        if (file) {
            return path.join(folder, file);
        }
        pending.push(...entries.filter(entry => entry.isDirectory() && !SKIPPED.has(entry.name.toLowerCase())).map(entry => path.join(folder, entry.name)));
    }
    return undefined;
}

/** Asks the language server for the analysis; the reason it could not as a message for the user */
async function analyse(server: CSharpServer, projectPath: string, assetsPath: string): Promise<UnusedReferencesResult | string> {
    const name = path.basename(projectPath, path.extname(projectPath));
    const source = sourceFileOf(projectPath);
    if (!source) {
        return t('{0} has no source file, so the language server cannot analyse it.', name);
    }
    try {
        const result = await server.document<{ assetsPath: string }, UnusedReferencesResult>(vscode.Uri.file(source), HANDLER, { assetsPath });
        return result ?? t('The C# language server did not answer for {0}.', name);
    } catch (error) {
        if (error instanceof ServerExtensionIncompatibleError) {
            return t('Remove Unused References cannot run in the language server of this C# extension.');
        }
        if (error instanceof RefactoringRefusedError) {
            return error.message;
        }
        if (/No handler found/i.test(errorReason(error))) {
            return t('The C# language server has not loaded {0} yet. Try again when it has.', name);
        }
        throw error;
    }
}

/**
 * Remove Unused References... on a project (or its Dependencies node): the analysis, and the rows of the dialog (the loader opens it with
 * them); undefined when there is nothing to show, the user was told why
 */
export async function findUnusedReferences(projectPath: string): Promise<UnusedReferenceRow[] | undefined> {
    const name = path.basename(projectPath, path.extname(projectPath));
    if (!SOURCE[path.extname(projectPath).toLowerCase()]) {
        void vscode.window.showInformationMessage(t('Remove Unused References works on C# and Visual Basic projects.'));
        return undefined;
    }
    if (!(await CSharpServer.isAvailable())) {
        void vscode.window.showWarningMessage(t('Remove Unused References needs the C# extension (its language server analyses the code).'));
        return undefined;
    }
    const assetsPath = path.join(path.dirname(projectPath), 'obj', 'project.assets.json');
    if (!fs.existsSync(assetsPath)) {
        void vscode.window.showWarningMessage(t('Restore {0} first: Remove Unused References reads which references bring which assemblies from obj/project.assets.json.', name));
        return undefined;
    }
    try {
        const server = (await features.refactorings()).server;
        const result = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: t('Looking for unused references in {0}...', name) },
            () => analyse(server, projectPath, assetsPath));
        if (typeof result === 'string') {
            void vscode.window.showWarningMessage(result);
            return undefined;
        }
        if (result.compileErrors > 0) {
            void vscode.window.showWarningMessage(result.compileErrors === 1
                ? t('{0} has a compile error. Fix it first: code that does not compile could make a reference it uses look unused.', name)
                : t('{0} has {1} compile errors. Fix them first: code that does not compile could make a reference it uses look unused.', name, result.compileErrors));
            return undefined;
        }
        const content = await fs.promises.readFile(projectPath, 'utf8');
        const rows = unusedReferenceRows(result, content, path.dirname(projectPath));
        log.info(`${name}: ${result.references.length} references, ${rows.length} unused (${result.analysedFrameworks} of ${result.frameworks} frameworks analysed)`);
        if (rows.length === 0) {
            void vscode.window.showInformationMessage(t('{0} has no unused references.', name));
            return undefined;
        }
        return rows;
    } catch (error) {
        log.error('Remove Unused References failed:', error);
        void vscode.window.showErrorMessage(t('Remove Unused References failed: {0}', errorReason(error)));
        return undefined;
    }
}
