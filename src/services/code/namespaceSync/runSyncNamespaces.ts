import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { isSystemPath, shouldSkipDirectory } from '../../../core/constants';
import { hasCSharpExtension, recommendedCSharpExtension } from '../../shared/csharpExtensionCheck';
import { NamespaceService } from '../namespaceService';
import { candidateFiles } from './syncPlan';
import { SyncAction, SyncDeps, syncNamespaces, syncSummary } from './namespaceSync';
import { t } from '../../../core/i18n';

const log = logger('NamespaceSync');

let outputChannel: vscode.OutputChannel | undefined;

/**
 * How many code actions the server resolves before they are returned. The Roslyn server offers
 * "Change namespace to '...'" WITHOUT an edit (probe of muhammad-sammy.csharp 2.160.9: kind `refactor`, only `data`;
 * the edit comes from `codeAction/resolve`). `vscode.executeCodeActionProvider` resolves the first N items
 * (`itemResolveCount`) before returning them, and the position of our action among them is not known (it was third
 * of four), so a generous N resolves all of them; they are few. An action that still has no edit then is reported.
 */
const RESOLVE_COUNT = 20;

/** The C# files below a directory, without descending into build output, hidden folders or system paths */
async function listCSharpFiles(root: string): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
        let entries: fs.Dirent[];
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch (error) {
            log.warn(`Cannot read ${dir}: ${error}`);
            return;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!shouldSkipDirectory(entry.name) && !entry.name.startsWith('.') && !isSystemPath(full)) {
                    await walk(full);
                }
            } else if (entry.isFile()) {
                found.push(full);
            }
        }
    };
    await walk(root);
    return candidateFiles(found, root);
}

/**
 * The file's document with the text on disk. VS Code keeps the document of a file deleted outside (a git checkout away) and, when the
 * file is written again (the checkout back), can take it in without reading its text: the server is then asked about the old text and
 * offers no fix for a namespace the file no longer has. A document without unsaved changes whose text differs from the file gets the
 * file's text (and is saved with it); unsaved changes are left alone.
 */
async function documentAsOnDisk(uri: vscode.Uri, file: string): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    if (document.isDirty) {
        return;
    }
    const disk = await fs.promises.readFile(file, 'utf8').catch(() => undefined);
    const lf = (text: string) => text.replace(/\r\n/g, '\n');
    if (disk === undefined || lf(disk) === lf(document.getText())) {
        return;
    }
    log.warn(`${file}: the open document is older than the file; it gets the file's text`);
    const edit = new vscode.WorkspaceEdit();
    const last = document.lineAt(document.lineCount - 1).range.end;
    edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), last), disk);
    if (await vscode.workspace.applyEdit(edit)) {
        await document.save();
    }
}

function createDeps(projectPath: string | undefined): SyncDeps {
    // the vscode.CodeAction behind each SyncAction, to apply its edit
    const originals = new Map<SyncAction, vscode.CodeAction>();

    return {
        parseNamespace: async file => {
            const content = await fs.promises.readFile(file, 'utf8');
            const info = NamespaceService.parseNamespaceFromContent(content);
            if (!info?.namespace) {
                return null;
            }
            // a column inside the name: the server offers the action there, not on a range from the start of the line
            const text = content.split('\n')[info.line];
            return { namespace: info.namespace, line: info.line, character: text.indexOf(info.namespace) + 1 };
        },
        expectedNamespace: file => NamespaceService.calculateExpectedNamespace(file, projectPath),
        codeActions: async (file, line, character) => {
            const uri = vscode.Uri.file(file);
            await documentAsOnDisk(uri, file);
            const position = new vscode.Position(line, character);
            const actions = await vscode.commands.executeCommand<Array<vscode.CodeAction | vscode.Command> | undefined>(
                'vscode.executeCodeActionProvider', uri, new vscode.Range(position, position), undefined, RESOLVE_COUNT);
            return (actions ?? []).map(item => {
                const action = item as vscode.CodeAction;
                const mapped: SyncAction = {
                    title: item.title,
                    edit: action.edit,
                    command: typeof action.command === 'string' ? action.command : action.command?.command ?? (item as vscode.Command).command,
                };
                originals.set(mapped, action);
                return mapped;
            });
        },
        applyAndSave: async action => {
            const original = originals.get(action);
            if (!original?.edit || !await vscode.workspace.applyEdit(original.edit)) {
                return false;
            }
            for (const [uri] of original.edit.entries()) {
                const document = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
                if (document?.isDirty) {
                    await document.save();
                }
            }
            return true;
        },
    };
}

/**
 * The namespace of one file changed to the one its folder asks for, through the server's "Change namespace to ..." action
 * (which also updates the files that use it, and saves them). False when the server offers no such action (no C# extension,
 * project not loaded yet, a file the refactoring does not handle). With `waitUntil` (a time, Date.now()) the server is asked
 * again every `retryMs` while it offers no fix, until then.
 */
export async function syncFileNamespace(file: string, waitUntil = 0, retryMs = 1000): Promise<boolean> {
    if (!hasCSharpExtension()) {
        return false;
    }
    const deps = createDeps(undefined);
    // A file just moved is still at its old place for the server (it learns of the move from its file watcher a few
    // seconds later, and until then has the file in Miscellaneous Files, where it offers no fix): asked again until it
    // offers the fix or `waitUntil` has passed. Only when the namespace differs from the folder's: a match needs no fix.
    // The wait shows as a notification the user can cancel (a file the server never offers the fix for waits it all).
    const first = await syncNamespaces([file], deps);
    if (first.changed.includes(file)) {
        return true;
    }
    if (first.mismatches === 0 || Date.now() + retryMs > waitUntil) {
        return false;
    }
    return vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: t('Waiting for the C# language server to load \'{0}\' at its new place...', path.basename(file)),
        cancellable: true,
    }, async (_progress, token) => {
        for (; ;) {
            await new Promise(resolve => setTimeout(resolve, retryMs));
            if (token.isCancellationRequested) {
                return false;
            }
            const result = await syncNamespaces([file], deps);
            if (result.changed.includes(file)) {
                return true;
            }
            if (result.mismatches === 0 || Date.now() + retryMs > waitUntil || token.isCancellationRequested) {
                return false;
            }
        }
    });
}

/**
 * Sync Namespaces like Visual Studio's: every C# file of a project or folder gets the namespace its folder asks
 * for, by applying the C# language server's "Change namespace to ..." action (which also updates the files that use it)
 */
export async function runSyncNamespaces(node: { kind: 'project' | 'folder'; path: string }): Promise<void> {
    const name = path.basename(node.path);
    if (!hasCSharpExtension()) {
        vscode.window.showWarningMessage(
            t('Sync Namespaces needs a C# extension. Install {0}.', recommendedCSharpExtension()));
        return;
    }

    const root = node.kind === 'project' ? path.dirname(node.path) : node.path;
    const files = await listCSharpFiles(root);
    if (files.length === 0) {
        vscode.window.showInformationMessage(t('No C# files to sync in {0}.', name));
        return;
    }

    const sync = t('Sync');
    const choice = await vscode.window.showInformationMessage(
        files.length === 1
            ? t('Sync namespaces of 1 file in {0} to match its folder? Other files that use it are updated too.', name)
            : t('Sync namespaces of {0} files in {1} to match their folders? Other files that use them are updated too.', files.length, name),
        { modal: true }, sync);
    if (choice !== sync) {
        return;
    }

    await vscode.workspace.saveAll(false);

    const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: t('Sync Namespaces: {0}', name), cancellable: true },
        (progress, token) => {
            let last = 0;
            return syncNamespaces(files, createDeps(node.kind === 'project' ? node.path : undefined), token, (index, total, file) => {
                // also in the log: the last message shows only a moment before the summary replaces it
                log.info(`Sync Namespaces progress: ${index} of ${total}: ${path.relative(root, file)}`);
                progress.report({ message: t('{0} of {1}: {2}', index, total, path.relative(root, file)), increment: (index - last) * 100 / total });
                last = index;
            });
        });

    const output = outputChannel ??= vscode.window.createOutputChannel('Sync Namespaces');
    output.clear();
    output.appendLine(`Sync Namespaces: ${name}`);
    output.appendLine(`Changed (${result.changed.length}):`);
    result.changed.forEach(f => output.appendLine(`  ${path.relative(root, f)}`));
    output.appendLine(`Failed (${result.failed.length}):`);
    result.failed.forEach(f => output.appendLine(`  ${path.relative(root, f.file)}: ${f.reason}`));

    const summary = syncSummary(result, files.length);
    log.info(summary.text);
    const show = summary.details ? t('Show Details') : undefined;
    const items = show ? [show] : [];
    const picked = summary.level === 'warning'
        ? await vscode.window.showWarningMessage(summary.text, ...items)
        : await vscode.window.showInformationMessage(summary.text, ...items);
    if (picked === show) {
        output.show();
    }
}
