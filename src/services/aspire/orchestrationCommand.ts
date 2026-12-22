import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { TemplateInfo } from '../../types/templateWizard';
import { findProjectFile } from '../templates/newProject';
import { forgetTemplates, readTemplates } from '../templates/templateCache';
import { dotnet } from '../templates/templateService';
import { addProjectReferences, projectReferencesOf } from '../project/projectReferences';
import { parseTargetFrameworks } from '../../parsers/targetFrameworks';
import { centralAppHostVersion, isAspireAppHost } from '../debug/aspire/aspireAppHost';
import { showAppHostHints } from '../debug/aspire/aspireHints';
import { DebugConfigService } from '../debug/debugConfigService';
import { SolutionService } from '../solution/solutionService';
import { setStartupProject } from '../debug/startupProject';
import {
    addServiceDefaultsCalls, appHostRegistrationStyle, isServiceDefaultsProject, orchestrationProjectNames, orchestrationServiceKind,
    registerInAppHost, templateFramework,
} from './orchestration';

const log = logger('AspireOrchestration');

export const APPHOST_TEMPLATE = 'aspire-apphost';
export const SERVICE_DEFAULTS_TEMPLATE = 'aspire-servicedefaults';
export const TEMPLATES_PACKAGE = 'Aspire.ProjectTemplates';

/** What Add > .NET Aspire Orchestrator Support needs of the solution */
export interface OrchestrationSolution {
    readonly solutionPath: string;
    /** The project files of the solution, absolute */
    projectPaths(): string[];
    addProject(projectPath: string): Promise<void>;
    setStartupProject(projectPath: string, askForProfile: boolean, launchProfile?: string): Promise<void>;
}

/** The outside world of the command: replaced in the tests */
export interface OrchestrationDeps {
    solution(): OrchestrationSolution | undefined;
    readTemplates(cwd: string): Promise<TemplateInfo[]>;
    forgetTemplates(): void;
    dotnet(args: string[], cwd: string): Promise<{ code: number; output: string }>;
    addReference(project: string, reference: string): Promise<string | undefined>;
    launchProfileNames(projectPath: string): string[];
    appHostCreated(appHostPath: string): void;
}

const defaultDeps: OrchestrationDeps = {
    solution() {
        const solution = SolutionService.getActiveSolution();
        return solution && {
            solutionPath: solution.solutionPath,
            projectPaths: () => [...solution.projects.keys()],
            addProject: projectPath => solution.addProject(projectPath),
            setStartupProject: (projectPath, ask, profile) => setStartupProject(solution, projectPath, ask, profile),
        };
    },
    readTemplates: cwd => readTemplates(cwd, vscode.env.language),
    forgetTemplates,
    dotnet,
    async addReference(project, reference) {
        const result = await addProjectReferences(project, [reference]);
        return result.error ?? (result.added.length === 0 ? result.refused[0] : undefined);
    },
    launchProfileNames: projectPath => DebugConfigService.launchProfileNames(projectPath),
    appHostCreated: showAppHostHints,
};

const nameOf = (projectPath: string) => path.basename(projectPath, path.extname(projectPath));
const readText = (file: string) => {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return '';
    }
};
const samePath = (a: string, b: string) => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();

/** The AppHost or ServiceDefaults to use when the solution has several: the user picks; undefined when cancelled */
async function pickOne(candidates: string[], placeHolder: string): Promise<string | undefined> {
    if (candidates.length <= 1) {
        return candidates[0];
    }
    const picked = await vscode.window.showQuickPick(candidates.map(file => ({ label: nameOf(file), description: file, file })), { placeHolder, ignoreFocusOut: true });
    return picked?.file;
}

/** The Aspire templates; offers `dotnet new install Aspire.ProjectTemplates` when they are missing. Undefined when not installed. */
async function aspireTemplates(deps: OrchestrationDeps, solutionDir: string): Promise<{ appHost: TemplateInfo; serviceDefaults: TemplateInfo } | undefined> {
    const find = (templates: TemplateInfo[]) => {
        const appHost = templates.find(template => template.shortName === APPHOST_TEMPLATE);
        const serviceDefaults = templates.find(template => template.shortName === SERVICE_DEFAULTS_TEMPLATE);
        return appHost && serviceDefaults ? { appHost, serviceDefaults } : undefined;
    };
    const found = find(await deps.readTemplates(solutionDir));
    if (found) {
        return found;
    }
    const install = t('Install');
    const choice = await vscode.window.showInformationMessage(
        t('The .NET Aspire project templates are not installed. Install them with dotnet new install Aspire.ProjectTemplates?'),
        { modal: true }, install);
    if (choice !== install) {
        return undefined;
    }
    const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: t('Installing the .NET Aspire project templates...') },
        () => deps.dotnet(['new', 'install', TEMPLATES_PACKAGE], solutionDir));
    deps.forgetTemplates();
    const installed = result.code === 0 ? find(await deps.readTemplates(solutionDir)) : undefined;
    if (!installed) {
        void vscode.window.showErrorMessage(t('Installing the .NET Aspire project templates failed: {0}', firstLines(result.output)));
    }
    return installed;
}

const firstLines = (output: string) => output.split(/\r?\n/).filter(line => line.trim()).slice(0, 6).join('\n');

/** `dotnet new <template>` into `<solution folder>/<name>` and the new project added to the solution; the project file, or undefined after an error message */
async function createProject(deps: OrchestrationDeps, solution: OrchestrationSolution, template: TemplateInfo, name: string, framework: string | undefined): Promise<string | undefined> {
    const solutionDir = path.dirname(solution.solutionPath);
    const dir = path.join(solutionDir, name);
    const result = await deps.dotnet(['new', template.shortName, '-n', name, '-o', dir, ...(framework ? ['--framework', framework] : [])], solutionDir);
    const projectFile = fs.existsSync(dir) ? findProjectFile(dir) : undefined;
    if (result.code !== 0 || !projectFile) {
        void vscode.window.showErrorMessage(t('Creating {0} failed: {1}', name, firstLines(result.output)));
        return undefined;
    }
    await solution.addProject(projectFile);
    return projectFile;
}

/** The AppHost's entry file: `AppHost.cs` (Aspire 9.4 and later) or `Program.cs` */
function appHostEntryFile(appHostPath: string): string {
    const dir = path.dirname(appHostPath);
    const appHostCs = path.join(dir, 'AppHost.cs');
    return fs.existsSync(appHostCs) ? appHostCs : path.join(dir, 'Program.cs');
}

/**
 * Visual Studio's Add > .NET Aspire Orchestrator Support on a web or worker project: the AppHost and ServiceDefaults from `dotnet new`
 * when the solution has none (a new AppHost becomes the startup project), the project registered in the AppHost, a reference to
 * ServiceDefaults and its calls in `Program.cs`. A second project only gets registered.
 */
export async function addAspireOrchestratorSupport(projectPath: string, deps: OrchestrationDeps = defaultDeps): Promise<void> {
    const solution = deps.solution();
    if (!solution) {
        void vscode.window.showErrorMessage(t('No solution is currently open'));
        return;
    }
    const projectXml = readText(projectPath);
    const kind = orchestrationServiceKind(projectXml);
    if (!kind) {
        void vscode.window.showInformationMessage(t('.NET Aspire orchestration is added to web and worker projects; {0} is neither.', nameOf(projectPath)));
        return;
    }
    const solutionDir = path.dirname(solution.solutionPath);
    const projects = solution.projectPaths();
    const appHosts = projects.filter(file => !samePath(file, projectPath) && isAspireAppHost(readText(file)));
    const defaultsProjects = projects.filter(file => !samePath(file, projectPath) && isServiceDefaultsProject(readText(file)));

    let appHost = await pickOne(appHosts, t('The AppHost to register {0} in', nameOf(projectPath)));
    if (appHosts.length > 1 && !appHost) {
        return;
    }
    let serviceDefaults = await pickOne(defaultsProjects, t('The ServiceDefaults project for {0}', nameOf(projectPath)));
    if (defaultsProjects.length > 1 && !serviceDefaults) {
        return;
    }

    let createdAppHost: string | undefined;
    if (!appHost || !serviceDefaults) {
        const templates = await aspireTemplates(deps, solutionDir);
        if (!templates) {
            return;
        }
        const frameworks = await parseTargetFrameworks(projectXml).catch(() => [] as string[]);
        // ServiceDefaults in the project's framework (or the newest below it), so the project can reference it
        const choices = templates.serviceDefaults.options.find(option => option.name.toLowerCase() === 'framework')?.choices?.map(choice => choice.value) ?? [];
        const forDefaults = templateFramework(frameworks, choices);
        if (!serviceDefaults && forDefaults.tooOld) {
            void vscode.window.showWarningMessage(t('{0} targets {1}, and the installed .NET Aspire templates make projects for {2} or later, which {0} cannot reference. Change its target framework first.',
                nameOf(projectPath), forDefaults.tooOld, forDefaults.oldest!));
            return;
        }
        const projectNames = new Set(projects.map(file => nameOf(file).toLowerCase()));
        const taken = (name: string) => projectNames.has(name.toLowerCase())
            || (fs.existsSync(path.join(solutionDir, name)) && fs.readdirSync(path.join(solutionDir, name)).length > 0);
        const names = orchestrationProjectNames(path.parse(solution.solutionPath).name, taken);
        const created = [...(appHost ? [] : [names.appHost]), ...(serviceDefaults ? [] : [names.serviceDefaults])];
        const add = t('Add');
        const confirmed = await vscode.window.showInformationMessage(
            t('Add .NET Aspire orchestration to {0}?', nameOf(projectPath)),
            {
                modal: true,
                detail: created.length === 2
                    ? t('Creates the projects {0} and {1} with dotnet new and adds them to the solution, registers {2} in the AppHost and references ServiceDefaults from it.', created[0], created[1], nameOf(projectPath))
                    : t('Creates the project {0} with dotnet new and adds it to the solution, registers {1} in the AppHost and references ServiceDefaults from it.', created[0], nameOf(projectPath)),
            },
            add);
        if (confirmed !== add) {
            return;
        }
        const made = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: t('Adding .NET Aspire orchestration...') },
            async () => {
                if (!serviceDefaults) {
                    serviceDefaults = await createProject(deps, solution, templates.serviceDefaults, names.serviceDefaults, forDefaults.framework);
                    if (!serviceDefaults) {
                        return false;
                    }
                }
                if (!appHost) {
                    // The template's default framework: Aspire 17's AppHost starts the project by path and needs none of its framework
                    appHost = createdAppHost = await createProject(deps, solution, templates.appHost, names.appHost, undefined);
                    if (!appHost) {
                        return false;
                    }
                }
                return true;
            });
        if (!made) {
            return;
        }
    }

    await enlist(deps, projectPath, kind, appHost!, serviceDefaults!);

    if (createdAppHost) {
        await solution.setStartupProject(createdAppHost, false, deps.launchProfileNames(createdAppHost)[0]);
        deps.appHostCreated(createdAppHost);
    }
}

/** Registers the project in the AppHost, references ServiceDefaults from it and adds its calls; says what is left to do by hand */
async function enlist(deps: OrchestrationDeps, projectPath: string, kind: 'web' | 'worker', appHost: string, serviceDefaults: string): Promise<void> {
    const problems: string[] = [];
    const byHand: { file: string; lines: string[] }[] = [];

    if (!projectReferencesOf(projectPath).some(reference => samePath(reference, serviceDefaults))) {
        const error = await deps.addReference(projectPath, serviceDefaults);
        if (error) {
            problems.push(t('The reference from {0} to {1} could not be added: {2}', nameOf(projectPath), nameOf(serviceDefaults), error));
        }
    }

    const style = appHostRegistrationStyle(readText(appHost), centralAppHostVersion(path.dirname(appHost)));
    const entryFile = appHostEntryFile(appHost);
    const relativePath = path.relative(path.dirname(appHost), projectPath).split(path.sep).join('/');
    const registration = registerInAppHost(readText(entryFile), { name: nameOf(projectPath), relativePath }, style);
    let registered = false;
    if ('text' in registration) {
        registered = writeOrNameLines(entryFile, readText(entryFile), registration.text, byHand);
    } else if ('line' in registration) {
        byHand.push({ file: entryFile, lines: [registration.line] });
    }
    if (style === 'projectReference' && !projectReferencesOf(appHost).some(reference => samePath(reference, projectPath))) {
        const error = await deps.addReference(appHost, projectPath);
        if (error) {
            problems.push(t('The reference from {0} to {1} could not be added: {2}', nameOf(appHost), nameOf(projectPath), error));
        }
    }

    const programFile = path.join(path.dirname(projectPath), 'Program.cs');
    const program = readText(programFile);
    const calls = addServiceDefaultsCalls(program, kind);
    if (program && calls.text !== program) {
        writeOrNameLines(programFile, program, calls.text, byHand);
    }
    if (calls.missing.length > 0) {
        byHand.push({ file: programFile, lines: calls.missing });
    }

    for (const problem of problems) {
        void vscode.window.showErrorMessage(problem);
    }
    if (byHand.length > 0) {
        // The lines end with ; themselves
        const where = byHand.map(entry => `${path.basename(entry.file)}: ${entry.lines.join(' ')}`).join(' ');
        log.info(`Left to add by hand: ${where}`);
        void vscode.window.showWarningMessage(t('{0} is in .NET Aspire orchestration, but some code could not be placed. Add it by hand: {1}', nameOf(projectPath), where));
    } else if (problems.length === 0) {
        void vscode.window.showInformationMessage(registered
            ? t('{0} is registered in {1} and uses {2}.', nameOf(projectPath), nameOf(appHost), nameOf(serviceDefaults))
            : t('{0} was registered in {1} already; it uses {2}.', nameOf(projectPath), nameOf(appHost), nameOf(serviceDefaults)));
    }
}

/**
 * Writes the changed text; a file that can't be written (read-only: a lock, file permissions) or is open with unsaved changes
 * (written behind the editor, saving it would drop the new lines or the user's) gets its new lines named to add by hand
 * instead of a raw error. True when written
 */
function writeOrNameLines(file: string, before: string, after: string, byHand: { file: string; lines: string[] }[]): boolean {
    try {
        if (vscode.workspace.textDocuments.some(document => document.isDirty && samePath(document.uri.fsPath, file))) {
            throw new Error('open with unsaved changes');
        }
        fs.writeFileSync(file, after);
        return true;
    } catch (error) {
        log.warn(`Could not write ${file}:`, error);
        const old = new Set(before.split(/\r?\n/).map(line => line.trim()));
        byHand.push({ file, lines: after.split(/\r?\n/).map(line => line.trim()).filter(line => line && !old.has(line)) });
        return false;
    }
}
