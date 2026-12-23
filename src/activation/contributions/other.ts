import * as vscode from 'vscode';
import * as features from '../../features/loaders';
import { explainNoDotnetFiles, explainNoFolder } from '../../services/solution/openWithoutFolder';
import { ERROR_LIST_VIEW } from '../../webview/providers/ErrorListViewProvider';
import { REFACTORING_COMMANDS } from '../../services/refactoring/refactoringCommands';
import type { DiagnosticScope } from '../../services/diagnostics/diagnosticsRollup';
import type { CommandContributions } from './types';

/** Tools > Options */
export const optionsCommands: CommandContributions = {
    'shinobi.options.open': () => async () => (await features.optionsPanel()).show(),
};

/** Properties of the active editor's project */
export const projectCommands: CommandContributions = {
    'shinobi.projectProperties.open': () => async () => (await features.projectPropertiesPanel()).showForActiveEditorOrPick(),
};

/** Code Cleanup on the active file */
export const codeCommands: CommandContributions = {
    'shinobi.codeCleanup.file': () => async () => (await features.activeFileCleanup()).runCodeCleanupOnActiveFile(),
};

/** File > New > Project... (a new solution) */
export const templateCommands: CommandContributions = {
    'shinobi.solution.new': () => async () => (await features.templateWizard()).openNewSolutionWizard(),
};

/** The refactorings of our server extension: their code loads with the first one run */
export const refactoringCommands: CommandContributions = Object.fromEntries(REFACTORING_COMMANDS.map(command =>
    [command, () => async (...args: unknown[]) => (await features.refactorings()).run(command, args)]));

/** View > Error List */
export const errorListCommands: CommandContributions = {
    'shinobi.internal.errorList.showScope': deps => (name: string, scope: DiagnosticScope) => deps.errorList.showScope(name, scope),
    // Without a folder (#103) or in one without .NET files the view is hidden and focusing it does nothing: say why instead
    'shinobi.errorList.show': deps => async () => await explainNoFolder('errorList', deps.context.globalState)
        || await explainNoDotnetFiles()
        || vscode.commands.executeCommand(`${ERROR_LIST_VIEW}.focus`),
};

/** The Test Explorer, loaded on the first request */
export const testingCommands: CommandContributions = {
    // The Solution Explorer calls this once the solution is loaded: tests of built projects show right away
    'shinobi.internal.refreshTests': deps => async () => (await deps.testExplorer()).refresh(false),
    // "Run Tests" / "Debug Tests" in the Solution Explorer context menu
    'shinobi.internal.runTests': deps => async (fsPath: string, debug: boolean) => (await deps.testExplorer()).runTestsAt(fsPath, debug),
};
