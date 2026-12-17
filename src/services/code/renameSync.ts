import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { registerRenameRelay, takeRename } from './renameRelay';
import { dirtyDocuments, findType, refreshForRenamedFile, isOwnRename, ownRename, renameTypeOfFile, saveChanged, typeNamesOfRename, typeStartingAt } from './typeRename';

const log = logger('RenameSync');

export const RENAME_SYMBOL_COMMAND = 'shinobi.renameSymbol';

const symbolsOf = async (uri: vscode.Uri) =>
    (await vscode.commands.executeCommand<vscode.DocumentSymbol[] | undefined>('vscode.executeDocumentSymbolProvider', uri)) ?? [];

/**
 * A file renamed in VS Code's Explorer (or anywhere but our Solution Explorer, which asks before the rename): like Visual Studio,
 * offers to rename the type named after the file and all references to it.
 */
export async function typeFollowsRenamedFiles(files: readonly { oldUri: vscode.Uri; newUri: vscode.Uri }[]): Promise<void> {
    for (const { oldUri, newUri } of files) {
        // whatever the file's type: the server has to see the new name
        if (path.extname(newUri.fsPath).toLowerCase() === '.cs' && !isOwnRename(newUri.fsPath)) {
            refreshForRenamedFile(newUri.fsPath);
        }
        const names = typeNamesOfRename(oldUri.fsPath, newUri.fsPath);
        if (!names || isOwnRename(newUri.fsPath)) {
            continue;
        }
        try {
            // the file is at its new path already: the type is looked for there, under its old name
            const edit = await renameTypeOfFile(newUri, names.oldName, names.newName, false);
            if (!edit) {
                continue;
            }
            const dirtyBefore = dirtyDocuments();
            if (!await vscode.workspace.applyEdit(edit)) {
                void vscode.window.showWarningMessage(t('Could not rename the type \'{0}\'.', names.oldName));
                continue;
            }
            await saveChanged(edit, dirtyBefore);
        } catch (error) {
            log.warn(`Renaming the type of ${newUri.fsPath} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

/** How long the rename box may stay open before we stop waiting for its result, and how long the server gets to report the new name */
const WATCH_MS = 120_000;
const SETTLE_MS = 400;
const CHECKS = 4;
/** How close together the edits of one rename arrive in the documents it changes */
const SAME_EDIT_MS = 100;

/**
 * F2 on the type of a file named after it: the rename of VS Code runs as it always does, then the file is offered the new name.
 * (A symbol rename raises no event, so the command wraps the rename and watches the file for the change.) Anywhere else F2 is the plain rename.
 */
export async function renameSymbol(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const named = editor?.document.languageId === 'csharp' ? await typeNamedAfterFile(editor) : undefined;
    if (!editor || !named) {
        await vscode.commands.executeCommand('editor.action.rename');
        return;
    }
    const uri = editor.document.uri;
    f2Running++;
    try {
        await renameAndOfferFile(uri, named);
    } finally {
        f2Running--;
    }
}

async function renameAndOfferFile(uri: vscode.Uri, named: { start: vscode.Position; oldName: string }): Promise<void> {
    log.info(`F2 on the type ${named.oldName} of ${path.basename(uri.fsPath)}: the file is offered the new name after the rename`);
    // the command may return before the rename box closes (and the box may stay open for a while): the file is watched
    const renamed = watchTypeRename(uri, named.start, named.oldName);
    await vscode.commands.executeCommand('editor.action.rename');
    try {
        const newName = await renamed;
        if (!newName) {
            log.info(`The type ${named.oldName} was not renamed (cancelled?), the file keeps its name`);
            return;
        }
        await offerFileRename(uri, newName);
    } catch (error) {
        log.warn(`Renaming the file of ${uri.fsPath} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/** F2 runs (it offers the file rename itself): the watch for renames made by VS Code's own Rename Symbol stays quiet meanwhile */
let f2Running = 0;

const declaration = /\b(?:class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+$/;

/**
 * Rename Symbol from the editor's context menu or the palette is VS Code's own command (the C# extension owns the rename): the file is
 * watched instead. A rename is one edit that turns the name in the declaration of a type of the file's name (`class Foo` in Foo.cs)
 * into another identifier; typing changes one character at a time, so it never looks like one. The language server has to confirm that
 * a type of the new name starts there, then the file is offered the new name like after F2.
 * The same name pasted over the declaration is that one edit too, and it renames no references. A rename is recognised by the rename relay
 * (`renameRelay.ts`, in front of the C# extension's provider, which saw the rename to that name), or, should the relay not be asked first
 * (the C# extension registered its provider again after ours), by changing other places with it: in the same edit of the file (the
 * constructor) or in other files at the same moment (VS Code applies a rename's workspace edit in one go).
 */
export function watchSymbolRenames(): vscode.Disposable {
    const asked = new Set<string>();
    /** When each document last changed (not by undo or redo): the other files of a rename change at the same moment */
    const changedAt = new Map<string, number>();
    return vscode.workspace.onDidChangeTextDocument(event => {
        const document = event.document;
        if (event.reason === undefined && event.contentChanges.length > 0) {
            changedAt.set(document.uri.toString(), Date.now());
        }
        // undo and redo of a rename are no new rename
        if (f2Running > 0 || event.reason !== undefined || document.languageId !== 'csharp' || document.uri.scheme === 'untitled') {
            return;
        }
        const oldName = path.basename(document.uri.fsPath, path.extname(document.uri.fsPath));
        const renamed = event.contentChanges.map(c => renamedDeclaration(oldName, document.lineAt(c.range.start.line).text, c)).find(r => r);
        if (!renamed) {
            return;
        }
        const key = `${document.uri.toString()}|${renamed.newName}`;
        if (asked.has(key)) {
            return;
        }
        const at = Date.now();
        const ownUri = document.uri.toString();
        const viaRenameSymbol = takeRename(renamed.newName);
        const severalPlaces = () => viaRenameSymbol || event.contentChanges.length > 1
            || [...changedAt].some(([uri, time]) => uri !== ownUri && Math.abs(time - at) <= SAME_EDIT_MS);
        for (const [uri, time] of changedAt) {
            if (at - time > 10 * SAME_EDIT_MS) {
                changedAt.delete(uri);
            }
        }
        asked.add(key);
        void confirmSymbolRename(document.uri, new vscode.Position(renamed.line, renamed.start), oldName, renamed.newName, severalPlaces)
            .catch(error => log.warn(`Renaming the file of ${document.uri.fsPath} failed: ${error instanceof Error ? error.message : String(error)}`))
            .finally(() => asked.delete(key));
    });
}

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const identifierChar = /[A-Za-z0-9_]/;

/**
 * The type declaration an edit of the file `oldName.cs` renamed, from the line after the edit: VS Code applies a rename as the smallest edit
 * (Gadget to Widget replaces "Ga" with "Wi"), so the identifier is read around the change and has to be `oldName` with just that part replaced.
 * A single character typed or deleted is typing (and a rename of one character is left to F2); a name that is not behind class, struct, interface, enum or record is a use.
 */
export function renamedDeclaration(oldName: string, line: string, change: { range: vscode.Range; rangeLength: number; text: string }): { newName: string; start: number; line: number } | undefined {
    if (change.range.start.line !== change.range.end.line || change.text.length + change.rangeLength <= 1) {
        return undefined;
    }
    const from = change.range.start.character;
    const to = from + change.text.length;
    let start = from;
    while (start > 0 && identifierChar.test(line[start - 1])) { start--; }
    let end = to;
    while (end < line.length && identifierChar.test(line[end])) { end++; }
    const newName = line.slice(start, end);
    const fits = newName !== oldName && identifier.test(newName)
        && (from - start) + change.rangeLength + (end - to) === oldName.length
        && oldName.startsWith(line.slice(start, from)) && oldName.endsWith(line.slice(to, end));
    return fits && declaration.test(line.slice(0, start)) ? { newName, start, line: change.range.start.line } : undefined;
}

async function confirmSymbolRename(uri: vscode.Uri, start: vscode.Position, oldName: string, newName: string, severalPlaces: () => boolean): Promise<void> {
    for (let check = 0; check < CHECKS; check++) {
        await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
        if (f2Running > 0) {
            return;
        }
        // No rename the relay saw, and only the declaration changed: an edit by hand (a name pasted over it), the references still use the old name
        if (!severalPlaces()) {
            log.info(`${oldName} in ${path.basename(uri.fsPath)} was replaced by ${newName} without changing other places: no Rename Symbol, the file keeps its name`);
            return;
        }
        const type = typeStartingAt(await symbolsOf(uri), start);
        if (type?.name === newName) {
            const newPath = path.join(path.dirname(uri.fsPath), newName + path.extname(uri.fsPath));
            // a rename of ours (the Solution Explorer's) moves the file with the type: nothing to ask, and the old file is gone
            if (isOwnRename(newPath) || !await exists(uri)) {
                return;
            }
            log.info(`Rename Symbol renamed the type ${oldName} of ${path.basename(uri.fsPath)} to ${newName}: the file is offered the new name`);
            await offerFileRename(uri, newName);
            return;
        }
    }
}

/** The new name of the type that starts at `start`, once the file changed and the server reports it; undefined when no rename came within the time */
function watchTypeRename(uri: vscode.Uri, start: vscode.Position, oldName: string): Promise<string | undefined> {
    return new Promise(resolve => {
        let settle: ReturnType<typeof setTimeout> | undefined;
        const finish = (name?: string) => {
            subscription.dispose();
            clearTimeout(limit);
            if (settle) { clearTimeout(settle); }
            resolve(name);
        };
        const check = async (left: number): Promise<void> => {
            const type = typeStartingAt(await symbolsOf(uri), start);
            if (type && type.name !== oldName) {
                finish(type.name);
            } else if (left > 1) {
                // the server may not have the change yet
                settle = setTimeout(() => void check(left - 1), SETTLE_MS);
            }
        };
        const subscription = vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document.uri.toString() !== uri.toString() || event.contentChanges.length === 0) {
                return;
            }
            if (settle) { clearTimeout(settle); }
            settle = setTimeout(() => void check(CHECKS), SETTLE_MS);
        });
        const limit = setTimeout(() => finish(undefined), WATCH_MS);
    });
}

/** The type under the cursor when the file carries its name */
async function typeNamedAfterFile(editor: vscode.TextEditor): Promise<{ start: vscode.Position; oldName: string } | undefined> {
    const uri = editor.document.uri;
    const oldName = path.basename(uri.fsPath, path.extname(uri.fsPath));
    const type = findType(await symbolsOf(uri), oldName);
    return type?.selectionRange.contains(editor.selection.active) ? { start: type.selectionRange.start, oldName } : undefined;
}

async function offerFileRename(uri: vscode.Uri, newTypeName: string): Promise<void> {
    const newPath = path.join(path.dirname(uri.fsPath), newTypeName + path.extname(uri.fsPath));
    if (typeNamesOfRename(uri.fsPath, newPath) === undefined) {
        return;
    }
    const oldFile = path.basename(uri.fsPath);
    const newFile = path.basename(newPath);
    if (await exists(vscode.Uri.file(newPath))) {
        void vscode.window.showWarningMessage(t('\'{0}\' exists already, so the file keeps the name \'{1}\'.', newFile, oldFile));
        return;
    }
    const choice = await vscode.window.showInformationMessage(t('Would you also like to rename the file \'{0}\' to \'{1}\'?', oldFile, newFile), t('Yes'), t('No'));
    if (choice !== t('Yes')) {
        return;
    }
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(uri, vscode.Uri.file(newPath));
    if (!await ownRename(newPath, () => Promise.resolve(vscode.workspace.applyEdit(edit)))) {
        void vscode.window.showWarningMessage(t('Could not rename {0}', oldFile));
        return;
    }
    refreshForRenamedFile(newPath);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
    try {
        await vscode.workspace.fs.stat(uri);
        return true;
    } catch {
        return false;
    }
}

export function registerRenameSync(context: vscode.ExtensionContext): void {
    registerRenameRelay(context, () => f2Running > 0);
    context.subscriptions.push(
        vscode.workspace.onDidRenameFiles(event => void typeFollowsRenamedFiles(event.files)),
        watchSymbolRenames(),
        vscode.commands.registerCommand(RENAME_SYMBOL_COMMAND, () => renameSymbol())
    );
}
