import * as vscode from 'vscode';
import { t } from '../../../core/i18n';
import { jsonToClasses } from './jsonToClasses';
import { xmlToClasses } from './xmlToClasses';
import { indentFor, nullableAt, projectNullable } from './pasteText';

/** The code for the clipboard's text, or the message why there is none */
async function generate(kind: 'json' | 'xml', text: string, document: vscode.TextDocument, at: vscode.Position): Promise<{ code: string } | { error: string }> {
    if (!text.trim()) {
        return { error: t('The clipboard is empty.') };
    }
    if (kind === 'xml') {
        const result = xmlToClasses(text);
        return 'code' in result ? result : { error: t('The clipboard does not hold valid XML: the error is at character {0}.', result.offset + 1) };
    }
    const before = document.getText(new vscode.Range(new vscode.Position(0, 0), at));
    const nullable = nullableAt(before, document.uri.scheme === 'file' ? await projectNullable(document.uri.fsPath) : undefined);
    const result = jsonToClasses(text, { nullable });
    if ('code' in result) {
        return result;
    }
    return { error: result.problem === 'notObject'
        ? t('The clipboard holds JSON, but no object or array.')
        : t('The clipboard does not hold valid JSON: the error is at character {0}.', result.offset + 1) };
}

/**
 * Visual Studio's Edit > Paste Special > Paste JSON As Classes / Paste XML As Classes: the clipboard's JSON or XML as C# classes, in
 * place of the selection of the active C# editor, indented like the line they go into.
 */
export async function pasteAsClasses(kind: 'json' | 'xml'): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'csharp') {
        void vscode.window.showInformationMessage(kind === 'json'
            ? t('Paste JSON As Classes works in a C# file: open one and put the cursor where the classes go.')
            : t('Paste XML As Classes works in a C# file: open one and put the cursor where the classes go.'));
        return;
    }
    const { document, selection } = editor;
    const result = await generate(kind, await vscode.env.clipboard.readText(), document, selection.start);
    if ('error' in result) {
        void vscode.window.showErrorMessage(result.error);
        return;
    }
    const line = document.lineAt(selection.start.line).text;
    const indent = /^\s*/.exec(line)![0].slice(0, selection.start.character);
    const { insertSpaces, tabSize, indentSize } = editor.options as { insertSpaces?: boolean; tabSize?: number; indentSize?: number };
    const unit = insertSpaces === false ? '\t' : ' '.repeat(Number(indentSize ?? tabSize ?? 4) || 4);
    const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    await editor.edit(edit => edit.replace(selection, indentFor(result.code, indent, unit, eol)));
}
