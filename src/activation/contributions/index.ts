import * as vscode from 'vscode';
import { buildCommands } from './build';
import { debugCommands } from './debug';
import { nugetCommands } from './nuget';
import { solutionCommands } from './solution';
import { toolsCommands } from './tools';
import { codeCommands, errorListCommands, optionsCommands, projectCommands, refactoringCommands, supportCommands, templateCommands, testingCommands } from './other';
import type { CommandContributions, CommandDeps } from './types';

/**
 * The commands of the features, registered by the activation in one loop (plan step 7: a feature adds its command here, in its own
 * file, not in extension.ts). The Solution Explorer's context menu commands come from core/contextMenus.ts, the .http client's and
 * Endpoints Explorer's from their entry.ts. src/test/unit/activation/activate.test.ts checks that every command of package.json is
 * registered once at activation; contributions.test.ts that each one here is in package.json. package.json's entries are generated from
 * each feature's *.manifest.ts (commandManifest.ts, `npm run generate:manifest`); commandManifest.test.ts checks both against this.
 */
export const featureCommands: Record<string, CommandContributions> = {
    build: buildCommands,
    debug: debugCommands,
    nuget: nugetCommands,
    'solution-explorer': solutionCommands,
    'dotnet-tools': toolsCommands,
    options: optionsCommands,
    project: projectCommands,
    code: codeCommands,
    templates: templateCommands,
    refactoring: refactoringCommands,
    diagnostics: errorListCommands,
    testing: testingCommands,
    support: supportCommands,
};

/** Registers the features' commands; the disposables go to the caller (context.subscriptions) */
export function registerFeatureCommands(deps: CommandDeps): vscode.Disposable[] {
    return Object.values(featureCommands).flatMap(commands =>
        Object.entries(commands).map(([command, handler]) => vscode.commands.registerCommand(command, handler(deps))));
}
