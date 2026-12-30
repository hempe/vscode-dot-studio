import * as vscode from 'vscode';
import * as features from '../../features/loaders';
import { explainNoDotnetFiles, explainNoFolder } from '../../services/solution/openWithoutFolder';
import { ERROR_LIST_VIEW } from '../../webview/providers/ErrorListViewProvider';
import { REFACTORING_COMMANDS } from '../../services/refactoring/refactoringCommands';
import type { DiagnosticScope } from '../../services/diagnostics/diagnosticsRollup';
import type { ListedSeverity } from '../../services/diagnostics/diagnosticsService';
import type { CommandContributions, RegistryIds } from './types';
import type { otherManifests } from './other.manifest';

/** The commands a feature of other.manifest.ts declares for the registry (each needs a handler here) */
type Declared<Feature extends keyof typeof otherManifests> = RegistryIds<typeof otherManifests[Feature]>;

/** Tools > Options */
export const optionsCommands: CommandContributions<Declared<'options'>> = {
    'shinobi.options.open': () => async () => (await features.optionsPanel()).show(),
};

/** Properties of the active editor's project */
export const projectCommands: CommandContributions<Declared<'project'>> = {
    'shinobi.projectProperties.open': () => async () => (await features.projectPropertiesPanel()).showForActiveEditorOrPick(),
};

/** Code Cleanup on the active file; Paste JSON / XML As Classes into it */
export const codeCommands: CommandContributions<Declared<'code'>> = {
    'shinobi.codeCleanup.file': () => async () => (await features.activeFileCleanup()).runCodeCleanupOnActiveFile(),
    // Visual Studio's Edit > Paste Special
    'shinobi.editor.pasteJsonAsClasses': () => async () => (await features.pasteAsClasses()).pasteAsClasses('json'),
    'shinobi.editor.pasteXmlAsClasses': () => async () => (await features.pasteAsClasses()).pasteAsClasses('xml'),
};

/** File > New > Project... (a new solution) */
export const templateCommands: CommandContributions<Declared<'templates'>> = {
    'shinobi.solution.new': () => async () => (await features.templateWizard()).openNewSolutionWizard(),
};

/** The refactorings of our server extension: their code loads with the first one run */
export const refactoringCommands = {
    ...Object.fromEntries(REFACTORING_COMMANDS.map(command =>
        [command, () => async (...args: unknown[]) => (await features.refactorings()).run(command, args)])),
    // Generate TypeScript Interface in the C# editor's context menu: the selection or the type at the cursor
    'shinobi.generateTypeScriptInterface': () => async () => (await features.refactorings()).generateTypeScriptFromEditor(),
} as unknown as CommandContributions<Declared<'refactoring'>>;

/** Report Issue...: the versions and the log, reviewed by the user, into a new GitHub issue (a caller can add a title and what went wrong) */
export const supportCommands: CommandContributions<Declared<'support'>> = {
    'shinobi.reportIssue': () => async (options?: { title?: string; description?: string }) => (await features.issueReporter()).report(options),
};

/** View > Error List */
export const errorListCommands: CommandContributions<Declared<'diagnostics'>> = {
    'shinobi.internal.errorList.showScope': deps => (name: string, scope: DiagnosticScope, severity?: ListedSeverity) => deps.errorList.showScope(name, scope, severity),
    // Without a folder (#103) or in one without .NET files the view is hidden and focusing it does nothing: say why instead
    'shinobi.errorList.show': deps => async () => await explainNoFolder('errorList', deps.context.globalState)
        || await explainNoDotnetFiles()
        || vscode.commands.executeCommand(`${ERROR_LIST_VIEW}.focus`),
};

/** The Test Explorer, loaded on the first request */
export const testingCommands: CommandContributions<never> = {
    // The Solution Explorer calls this once the solution is loaded: tests of built projects show right away
    'shinobi.internal.refreshTests': deps => async () => (await deps.testExplorer()).refresh(false),
    // "Run Tests" / "Debug Tests" in the Solution Explorer context menu
    'shinobi.internal.runTests': deps => async (fsPath: string, debug: boolean) => (await deps.testExplorer()).runTestsAt(fsPath, debug),
};
