import { buildOptionArgs } from './buildOptions';
import * as vscode from 'vscode';
import * as path from 'path';
import { SolutionService } from '../solution/solutionService';
import { sln } from '../../core/utils';
import { BuildConfiguration } from './buildConfiguration';
import { EMIT_GENERATED_FILES } from '../diagnostics/analyzers';
import { Settings } from '../shared/settings';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import { UnloadedProjects } from '../solution/unloadedProjects';
import { platformProperty } from './configurationManager/configurationManager';
import { activeProjectBuild } from './activeBuild';
import { BUILD_ENV } from './buildEnvironment';
import { realFilePath } from '../shared/linkedFolders';

export const DOTNET_TASK_TYPE = 'shinobi-dotnet';

export type DotnetTaskAction = 'build' | 'rebuild' | 'clean' | 'restore' | 'publish' | 'pack';
/** The actions offered for the solution and every project; publish tasks come from publish profiles, pack is for libraries */
export const DOTNET_TASK_ACTIONS: readonly DotnetTaskAction[] = ['build', 'rebuild', 'clean', 'restore'];

export interface DotnetTaskDefinition extends vscode.TaskDefinition {
    readonly type: typeof DOTNET_TASK_TYPE;
    readonly action: DotnetTaskAction;
    /** Absolute path of the solution or project file */
    readonly target: string;
    /** Debug, Release, ...; the active solution configuration when not set (publish: the profile's) */
    readonly configuration?: string;
    /** Publish profile (Properties/PublishProfiles/<profile>.pubxml), for publish */
    readonly profile?: string;
    /** For publish: the folder when the profile names it only as PublishUrl (an older Visual Studio's), which dotnet publish ignores */
    readonly publishDir?: string;
    /** For publish: a container profile, which runs the SDK's PublishContainer target (a console app's publish ignores WebPublishMethod=Container) */
    readonly container?: boolean;
    /** For build: more MSBuild properties (`-property:Name=value`), e.g. the F5 build of a .NET Framework app for x64 (#134) */
    readonly properties?: readonly string[];
    /**
     * For publish: an Azure App Service profile, built into `publishDir` (then zip-deployed by the Publish tab): its own Web Deploy
     * step needs msdeploy.exe (Windows) and its Zip Deploy step the basic-auth password, so the profile publishes as FileSystem
     */
    readonly azure?: boolean;
    /**
     * A file MSBuild writes its errors to (`-flp9:LogFile=...;ErrorsOnly`): on Windows VS Code can report exit code 0 for a failed
     * process (node-pty's ConPTY exit code arrives after the pipe closed: undefined, which VS Code's terminal turns into 0), so a
     * caller that must not take a failure for a success also reads the errors (runCheckedTask)
     */
    readonly errorLog?: string;
}

/**
 * ForceNoAlign: MSBuild wraps its lines at the console width, and on Windows (ConPTY) the wrap becomes a real line break: a message in
 * a long path then reached `$msCompile` as `\\Order.cs(15,13): warning ...`, with no folder (the Error List put it under Miscellaneous
 * Files and could not open it). See BUILD_ENV for the terminal logger, which ignores these parameters
 */
const QUIET = ['-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign'];

/**
 * `dotnet` arguments for an action; build output uses full paths so `$msCompile` links resolve, and
 * builds write the source generators' output for Dependencies > Analyzers
 */
export function dotnetTaskArgs(action: DotnetTaskAction, target: string, configuration: string, profile?: string, emitGeneratedFiles = true, platform?: string, publishDir?: string, buildOptions: readonly string[] = [], container = false, azure = false): string[] {
    const folder = (dir: string) => `${dir}${dir.endsWith(path.sep) ? '' : path.sep}`;
    const config = ['--configuration', configuration, ...platformProperty(platform), ...buildOptions];
    const generated = emitGeneratedFiles ? [EMIT_GENERATED_FILES] : [];
    switch (action) {
        case 'build': return ['build', target, ...config, ...QUIET, '-property:GenerateFullPaths=true', ...generated];
        case 'rebuild': return ['build', target, ...config, '--no-incremental', ...QUIET, '-property:GenerateFullPaths=true', ...generated];
        case 'clean': return ['clean', target, ...config, ...QUIET];
        case 'restore': return ['restore', target];
        case 'pack': return ['pack', target, ...config, ...QUIET, '-property:GenerateFullPaths=true'];
        // The profile's configuration (Configuration, else LastUsedBuildConfiguration): without it dotnet publish takes Release (#123)
        case 'publish': return ['publish', target, `-property:PublishProfile=${profile}`, ...(azure && publishDir ? ['-property:WebPublishMethod=FileSystem', `-property:PublishUrl=${folder(publishDir)}`] : []), ...(container ? ['-target:PublishContainer'] : []), ...(configuration ? ['--configuration', configuration] : []), ...buildOptions, ...(publishDir ? [`-property:PublishDir=${folder(publishDir)}`] : []), ...QUIET, '-property:GenerateFullPaths=true'];
    }
}

/** MSBuild's errors into `errorLog` as well (logger 9: a -flp in the user's build options keeps logger 0) */
export function errorLogArgs(errorLog: string | undefined): string[] {
    return errorLog ? [`-flp9:LogFile=${errorLog};ErrorsOnly`] : [];
}

/** Creates the task for a definition; the solution build is the default build task (Ctrl+Shift+B) */
export function createDotnetTask(
    definition: DotnetTaskDefinition,
    scope: vscode.WorkspaceFolder | vscode.TaskScope = solutionWorkspaceFolder() ?? vscode.TaskScope.Workspace
): vscode.Task {
    const { action, target } = definition;
    // A solution build applies the solution's mapping itself; a project build ignores the solution, so the mapping is applied here
    const projectBuild = sln(target) ? undefined : activeProjectBuild(target);
    const configuration = definition.configuration ?? projectBuild?.configuration ?? BuildConfiguration.active;
    const platform = projectBuild ? projectBuild.platform : BuildConfiguration.activePlatform;
    const targetName = path.basename(target, path.extname(target));
    // Unloaded projects are left out of solution builds through a solution filter
    const buildTarget = sln(target) ? UnloadedProjects.buildTarget(target, SolutionService.getActiveSolution()?.projects.keys() ?? []) : target;
    const task = new vscode.Task(
        definition,
        scope,
        definition.profile ? `${action} ${targetName} (${definition.profile})` : `${action} ${targetName}`,
        DOTNET_TASK_TYPE,
        // By the real path: through a linked folder MSBuild would see some projects under both spellings (#190); what it reports
        // is spelled back as the folder is open (DiagnosticsService)
        new vscode.ProcessExecution('dotnet', dotnetTaskArgs(action, realFilePath(buildTarget), action === 'publish' ? definition.configuration ?? '' : configuration, definition.profile, Settings.emitGeneratedFiles(), platform, definition.publishDir, [...buildOptionArgs(Settings.buildOptions()), ...(definition.properties ?? [])], definition.container === true, definition.azure === true).concat(errorLogArgs(definition.errorLog)), { cwd: path.dirname(realFilePath(target)), env: BUILD_ENV }),
        action === 'restore' ? [] : ['$msCompile']
    );
    if (action !== 'publish' && action !== 'pack') {
        task.group = action === 'build' && sln(target)
            ? { id: vscode.TaskGroup.Build.id, isDefault: true } as vscode.TaskGroup
            : vscode.TaskGroup.Build;
    }
    return task;
}

function isDotnetTaskDefinition(definition: vscode.TaskDefinition): definition is DotnetTaskDefinition {
    return typeof definition.target === 'string'
        && (DOTNET_TASK_ACTIONS.includes(definition.action) || (definition.action === 'publish' && typeof definition.profile === 'string')
            || definition.action === 'pack');
}

/** Build, rebuild, clean and restore for the active solution and each of its projects */
export class DotnetTaskProvider implements vscode.TaskProvider {
    /**
     * Answers at once: VS Code drops a provider's tasks that take longer than 5 s (Ctrl+Shift+B then found no build task), so the wait
     * for the C# extension's restore is in the command Ctrl+Shift+B runs (shinobi.build.runBuildTask), not here
     */
    provideTasks(): vscode.Task[] {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            return [];
        }
        const targets = [solution.solutionPath, ...[...solution.projects.keys()].sort()];
        return targets.flatMap(target =>
            DOTNET_TASK_ACTIONS.map(action => createDotnetTask({ type: DOTNET_TASK_TYPE, action, target })));
    }

    resolveTask(task: vscode.Task): vscode.Task | undefined {
        // VS Code requires the resolved task to keep the original definition object
        return isDotnetTaskDefinition(task.definition)
            ? createDotnetTask(task.definition, task.scope as vscode.WorkspaceFolder | vscode.TaskScope | undefined)
            : undefined;
    }
}
