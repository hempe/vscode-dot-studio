import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';

const log = logger('NamespaceSync');

/** The code action the Roslyn server offers on the namespace of a file that does not match its folder */
const CHANGE_NAMESPACE = /^Change namespace to '/;

/** What the sync needs to know about a code action; `edit` is the resolved WorkspaceEdit (opaque here) */
export interface SyncAction {
    title: string;
    edit?: unknown;
    /** Command id; "Fix All: ..." entries are commands (`roslyn.client.fixAllCodeAction`) and never picked */
    command?: string;
}

export interface SyncDeps {
    /** The namespace declaration of the file; `character` is a column inside the name, where the server offers the action */
    parseNamespace(file: string): Promise<{ namespace: string; line: number; character: number } | null>;
    /** The namespace the file's folder asks for (null when unknown) */
    expectedNamespace(file: string): Promise<string | null>;
    /** The code actions at that position, with their edits resolved */
    codeActions(file: string, line: number, character: number): Promise<SyncAction[]>;
    /** Applies the edit of the action and saves every document it touched; false when the edit was refused */
    applyAndSave(action: SyncAction): Promise<boolean>;
}

export interface SyncResult {
    changed: string[];
    unchanged: number;
    failed: Array<{ file: string; reason: string }>;
    cancelled: boolean;
    /** Files whose namespace differs from the one their folder asks for although the server offered no action */
    mismatches: number;
}

function changeNamespaceAction(actions: SyncAction[]): SyncAction | undefined {
    return actions.find(a => CHANGE_NAMESPACE.test(a.title) && !/^Fix All/i.test(a.title) && a.command !== 'roslyn.client.fixAllCodeAction');
}

/** What became of one file: changed, left alone (without or with a namespace that differs from its folder's), or failed */
type FileOutcome = { kind: 'changed' } | { kind: 'unchanged' } | { kind: 'mismatch' } | { kind: 'failed'; reason: string };

/** Asks the server for the file's "Change namespace" action and applies it */
async function syncFile(file: string, deps: SyncDeps): Promise<FileOutcome> {
    try {
        const declaration = await deps.parseNamespace(file);
        if (!declaration) {
            return { kind: 'unchanged' };
        }

        const action = changeNamespaceAction(await deps.codeActions(file, declaration.line, declaration.character));
        if (!action) {
            const expected = await deps.expectedNamespace(file);
            if (expected && expected !== declaration.namespace) {
                log.warn(`${file}: namespace ${declaration.namespace} differs from ${expected}, but the server offers no fix`);
                return { kind: 'mismatch' };
            }
            return { kind: 'unchanged' };
        }
        if (!action.edit) {
            return { kind: 'failed', reason: 'the language server returned no edit' };
        }
        if (!await deps.applyAndSave(action)) {
            return { kind: 'failed', reason: 'the edit could not be applied' };
        }

        // asked once more, not looped: an action that stays offered would otherwise never end
        if (changeNamespaceAction(await deps.codeActions(file, declaration.line, declaration.character))) {
            return { kind: 'failed', reason: 'namespace still does not match' };
        }
        log.info(`${file}: ${action.title}`);
        return { kind: 'changed' };
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        log.error(`${file}: ${reason}`);
        return { kind: 'failed', reason };
    }
}

/**
 * Applies the server's "Change namespace to ..." action to each file, strictly one after the other: the edit also
 * rewrites references in other files, so the next file must be asked after the previous edit is saved. A file whose namespace
 * differs from its folder's but got no fix is asked once more at the end: right after the start the server can still be loading its
 * project (the file is a miscellaneous one until then and gets no fix) while the files after it get theirs (Windows CI, 2026-12-25)
 */
export async function syncNamespaces(
    files: string[],
    deps: SyncDeps,
    token?: { isCancellationRequested: boolean },
    onFile?: (index: number, total: number, file: string) => void
): Promise<SyncResult> {
    const result: SyncResult = { changed: [], unchanged: 0, failed: [], cancelled: false, mismatches: 0 };
    const count = (file: string, outcome: FileOutcome) => {
        if (outcome.kind === 'changed') {
            result.changed.push(file);
        } else if (outcome.kind === 'failed') {
            result.failed.push({ file, reason: outcome.reason });
        } else {
            result.unchanged++;
            if (outcome.kind === 'mismatch') {
                result.mismatches++;
            }
        }
    };

    const withoutFix: string[] = [];
    for (const [index, file] of files.entries()) {
        if (token?.isCancellationRequested) {
            result.cancelled = true;
            break;
        }
        onFile?.(index + 1, files.length, file);
        const outcome = await syncFile(file, deps);
        // A single file: nothing in between gives the server time (syncFileNamespace waits on its own)
        if (outcome.kind === 'mismatch' && files.length > 1) {
            withoutFix.push(file);
        } else {
            count(file, outcome);
        }
    }

    for (const file of withoutFix) {
        if (token?.isCancellationRequested) {
            result.cancelled = true;
        }
        count(file, result.cancelled ? { kind: 'mismatch' } : await syncFile(file, deps));
    }
    return result;
}

/**
 * The message after a sync, and whether it offers the details of the failures. "Change namespace" is Roslyn's Sync Namespace refactoring,
 * offered whatever IDE0130's severity and .editorconfig say; the server leaves it out for a file of a project it has not loaded
 * (Miscellaneous Files), a partial type declared in more than one file, several or nested namespaces, a file outside its project's folder (linked), or folder names
 * that make no namespace.
 */
export function syncSummary(result: SyncResult, total: number): { text: string; level: 'info' | 'warning'; details: boolean } {
    const failed = result.failed.length;
    const changed = result.changed.length;
    const done = result.cancelled ? t(' (cancelled after {0} of {1} files)', changed + result.unchanged + failed, total) : '';

    if (changed === 0 && failed === 0) {
        if (result.mismatches > 0) {
            return {
                text: result.mismatches === 1
                    ? t('The language server offered no fix for one file whose namespace differs from its folder. It offers none while it is still loading the project (try again in a moment), nor for a file with a partial type that has parts in other files, with more than one namespace, or outside its project\'s folder.{0}', done)
                    : t('The language server offered no fix for {0} files whose namespaces differ from their folder. It offers none while it is still loading the project (try again in a moment), nor for a file with a partial type that has parts in other files, with more than one namespace, or outside its project\'s folder.{1}', result.mismatches, done),
                level: 'warning',
                details: false,
            };
        }
        return { text: result.cancelled ? t('Sync Namespaces cancelled, nothing changed{0}', done) : t('All namespaces already match'), level: 'info', details: false };
    }
    const text = t('Synced namespaces in {0} of {1} files', changed, total) + (failed ? t(', {0} failed', failed) : '') + done;
    return { text, level: failed ? 'warning' : 'info', details: true };
}
