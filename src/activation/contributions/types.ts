import type * as vscode from 'vscode';
import type { SolutionWebviewProvider } from '../../webview/providers/SolutionWebviewProvider';
import type { ErrorListViewProvider } from '../../webview/providers/ErrorListViewProvider';
import type { FrameworkDropdownService } from '../../services/debug/frameworkDropdownService';
import type { TestExplorer } from '../../services/testing/testExplorer';

/**
 * What the commands of the features need from the activation, handed in instead of read from closures in activate() (architecture
 * finding 10): a test builds the commands with fakes of these.
 */
export interface CommandDeps {
    context: vscode.ExtensionContext;
    solutionExplorer: SolutionWebviewProvider;
    errorList: ErrorListViewProvider;
    frameworkDropdown: FrameworkDropdownService;
    /** The Test Explorer, loaded on the first call */
    testExplorer(): Promise<TestExplorer>;
    /** The NuGet manager's editor provider, made on the first call (an editor that opens needs it) */
    nugetEditorProvider(): Promise<unknown>;
    /** The workspace folder a file belongs to */
    rootOf(filePath: string): string | undefined;
}

/** A command takes what VS Code or its caller passes */
export type CommandHandler = (...args: any[]) => unknown;

/** A feature's commands: command id (package.json, or `shinobi.internal.*`) → its handler, made from the activation's dependencies */
export type CommandContributions = Record<string, (deps: CommandDeps) => CommandHandler>;
