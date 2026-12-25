import * as vscode from 'vscode';
import { CSharpServer, RefactoringRefusedError } from './csharpServer';
import { showRefactoringFailure } from './applyResult';
import { t } from '../../core/i18n';

/** Generate TypeScript Interface in the C# editor's context menu (and the Command Palette): the selection, or the type at the cursor */
export const GENERATE_TYPESCRIPT_COMMAND = 'shinobi.generateTypeScriptInterface';

const HANDLER = 'Shinobi.Refactorings.TypeScriptInterfacesHandler';

/** What the server answers (Shinobi.Refactorings TypeScriptResult) */
export interface TypeScriptResult {
    typeScript: string;
    typeNames: string[];
    /** How the property names are written: camelCase, snake_case..., or asIs (the C# names) */
    naming: string;
    /** Why: options (a PropertyNamingPolicy in `namingFile`), aspNetCore, web (JsonSerializerDefaults.Web) or default */
    namingSource: 'options' | 'aspNetCore' | 'web' | 'default';
    namingFile?: string | null;
}

interface Position { line: number; character: number }

/** Where the TypeScript goes; `copy`: the clipboard, `editor`: a new untitled TypeScript editor */
export type TypeScriptTarget = 'copy' | 'editor';

/** The sentence under the quick pick: how the property names are written and why */
export function namingNote(result: Pick<TypeScriptResult, 'naming' | 'namingSource' | 'namingFile'>): string {
    const naming = result.naming === 'asIs' ? t('as in C#') : result.naming;
    switch (result.namingSource) {
        case 'options': return t('Property names: {0}, as {1} sets them.', naming, result.namingFile ?? '');
        case 'aspNetCore': return t('Property names: camelCase, the default of ASP.NET Core.');
        case 'web': return t('Property names: camelCase, as JsonSerializerDefaults.Web writes them.');
        default: return t('Property names: as in C# (no ASP.NET Core project uses these types).');
    }
}

/** One level of indentation of the TypeScript editor: a tab or the tab size in spaces */
function indent(): string {
    const editor = vscode.workspace.getConfiguration('editor', { languageId: 'typescript' });
    const size = editor.get<number>('tabSize', 4);
    return editor.get<boolean>('insertSpaces', true) ? ' '.repeat(typeof size === 'number' && size > 0 ? size : 4) : '\t';
}

/**
 * Asks the server for the TypeScript of the types (the selection or the type at the cursor; the whole file when `selection` is undefined),
 * then where it goes: the clipboard or a new TypeScript editor (a quick pick, as Visual Studio's Paste Special asks).
 */
export async function generateTypeScript(server: CSharpServer, uri: vscode.Uri, selection: vscode.Range | undefined): Promise<void> {
    const title = t('Generate TypeScript Interface');
    try {
        const at = (p: vscode.Position): Position => ({ line: p.line, character: p.character });
        const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Generating TypeScript...') },
            () => server.document<unknown, TypeScriptResult>(uri, HANDLER, {
                start: selection ? at(selection.start) : null,
                end: selection ? at(selection.end) : null,
                indent: indent(),
            }));
        if (!result) {
            throw new Error(t('The language server gave no answer.'));
        }
        const names = result.typeNames.join(', ');
        const picked = await vscode.window.showQuickPick<vscode.QuickPickItem & { target: TypeScriptTarget }>([
            { label: t('Copy to Clipboard'), description: t('Paste it into your frontend\'s code'), target: 'copy' },
            { label: t('Open in New Editor'), description: t('An unsaved TypeScript file'), target: 'editor' },
        ], { title: t('TypeScript for {0}', names), placeHolder: namingNote(result) });
        if (!picked) {
            return;
        }
        if (picked.target === 'copy') {
            await vscode.env.clipboard.writeText(result.typeScript);
            void vscode.window.showInformationMessage(t('The TypeScript for {0} is on the clipboard.', names));
            return;
        }
        const document = await vscode.workspace.openTextDocument({ language: 'typescript', content: result.typeScript });
        await vscode.window.showTextDocument(document);
    } catch (error) {
        // Not on a type, a file without types: the server's reason, nothing else happened
        if (error instanceof RefactoringRefusedError) {
            void vscode.window.showInformationMessage(error.message);
            return;
        }
        showRefactoringFailure(title, error);
    }
}
