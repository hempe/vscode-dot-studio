import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { CSharpServer, SERVER_EXTENSION_PATHS } from './csharpServer';
import { showRefactoringFailure } from './applyResult';
import { ExtractMethodChecked, EXTRACT_METHOD_CHECKED, EXTRACT_LOCAL_FUNCTION_CHECKED } from './extractMethodChecked';
import { PickChoice, TypeRefactoring } from './typeRefactoring';
import { EXTRACT_INTERFACE } from './extractInterface';
import { EXTRACT_PARTIAL } from './extractPartial';
import { EXTRACT_SUPERCLASS } from './extractSuperclass';
import { PULL_UP } from './pullUp';
import { USE_BASE_TYPE } from './useBaseType';
import { PUSH_DOWN } from './pushDown';
import { CONVERT_TYPE } from './convertType';
import { EXTRACT_CLASS } from './extractClass';
import { MOVE_TYPE_NAMESPACE } from './moveTypeNamespace';
import { CHANGE_SIGNATURE } from './changeSignature';
import { generateTypeScript } from './typeScriptInterfaces';

interface Refactoring {
    command: string;
    title: string;
    provider: vscode.CodeActionProvider;
    run(...args: never[]): Promise<void>;
}

/**
 * The refactorings of our server extension, as one code action provider for C# files (the refactoring chunk, loaded by the first
 * request for code actions): the actions of all of them in the order they were registered one by one before, and the run of each
 * command, with a failure shown under the refactoring's title.
 */
export class Refactorings implements vscode.CodeActionProvider {
    static readonly metadata: vscode.CodeActionProviderMetadata = {
        providedCodeActionKinds: [vscode.CodeActionKind.RefactorExtract, vscode.CodeActionKind.RefactorRewrite, vscode.CodeActionKind.RefactorMove],
    };

    readonly server: CSharpServer;
    private readonly all: Refactoring[];

    /** `pick` shows the form of a refactoring that asks for choices (the refactoring panel) */
    constructor(extensionUri: vscode.Uri | undefined, pick: PickChoice) {
        this.server = new CSharpServer(extensionUri ? SERVER_EXTENSION_PATHS.map(dll => vscode.Uri.joinPath(extensionUri, dll).fsPath) : []);
        const checked = [EXTRACT_METHOD_CHECKED, EXTRACT_LOCAL_FUNCTION_CHECKED].map(extraction => new ExtractMethodChecked(this.server, extraction));
        const typed = [EXTRACT_INTERFACE, EXTRACT_PARTIAL, EXTRACT_SUPERCLASS, PULL_UP, USE_BASE_TYPE, PUSH_DOWN, CONVERT_TYPE, EXTRACT_CLASS, MOVE_TYPE_NAMESPACE, CHANGE_SIGNATURE]
            .map(spec => new TypeRefactoring(this.server, spec, pick));
        this.all = [
            ...checked.map(extraction => ({ command: extraction.extraction.command, title: extraction.extraction.title, provider: extraction, run: extraction.run.bind(extraction) })),
            ...typed.map(refactoring => ({ command: refactoring.spec.command, title: refactoring.spec.actionTitle, provider: refactoring, run: refactoring.run.bind(refactoring) })),
        ];
    }

    commands(): string[] {
        return this.all.map(refactoring => refactoring.command);
    }

    async provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext, token: vscode.CancellationToken): Promise<vscode.CodeAction[]> {
        const actions = await Promise.all(this.all.map(refactoring => refactoring.provider.provideCodeActions(document, range, context, token)));
        return actions.flatMap(found => (found ?? []) as vscode.CodeAction[]);
    }

    /**
     * Generate TypeScript Interface from the C# editor: the types in the selection, or the type at the cursor (the server picks the
     * innermost one around it)
     */
    async generateTypeScriptFromEditor(): Promise<void> {
        const editor = vscode.window.activeTextEditor;
        if (!editor || editor.document.languageId !== 'csharp') {
            void vscode.window.showInformationMessage(t('Open a C# file to generate TypeScript from its types.'));
            return;
        }
        await generateTypeScript(this.server, editor.document.uri, editor.selection);
    }

    /** Generate TypeScript Interface on a C# file of the Solution Explorer: all its types */
    async generateTypeScriptForFile(filePath: string): Promise<void> {
        await generateTypeScript(this.server, vscode.Uri.file(filePath), undefined);
    }

    async run(command: string, args: unknown[]): Promise<void> {
        const refactoring = this.all.find(candidate => candidate.command === command);
        if (!refactoring) {
            return;
        }
        try {
            await refactoring.run(...(args as never[]));
        } catch (error) {
            showRefactoringFailure(refactoring.title, error);
        }
    }
}
