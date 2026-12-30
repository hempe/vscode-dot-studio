import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFile } from 'child_process';
import { logger } from '../../core/logger';
import { SolutionService } from '../solution/solutionService';
import { NamespaceService } from '../code/namespaceService';
import { extractTargetFrameworks } from '../debug/launch/targetFramework';
import { TemplateInfo, WizardInit, WizardTemplate } from '../../types/templateWizard';
import { cliLanguageEnv, optionArgs, readTemplates } from './templateCache';
import { BUILTIN_ITEMS, FSHARP_ITEMS, VB_ITEMS, builtinItemContent, fsharpItemContent, itemBaseName, projectLanguage, replaceNamespace, vbItemContent } from './itemTemplates';
import { PLAIN_FILES, plainFileName, solutionItemFile, solutionItemTemplates } from './solutionItemTemplates';
import { defaultProjectLocation, findProjectFile, isValidProjectName, mostCommonFramework, solutionLayout } from './newProject';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import { keepSolutionTextStyle } from '../shared/keepSolutionTextStyle';
import { t } from '../../core/i18n';
import { itemNameProblem } from '../project/itemNames';
import { projectFileKind } from '../../parsers/projectKind';
import { upperCaseDrive } from '../../core/windowsPath';

const log = logger('Templates');
const RECENT_PROJECT_TEMPLATES = 'shinobi.recentProjectTemplates';
const PROJECT_LANGUAGE = 'shinobi.newProjectLanguage';
const BUILTIN_PREFIX = 'builtin:';

let globalState: vscode.Memento | undefined;
let output: vscode.OutputChannel | undefined;

/** Called on activation: recently used project templates are kept per user */
export function initializeTemplates(state: vscode.Memento): void {
    globalState = state;
}

function outputChannel(): vscode.OutputChannel {
    return output ??= vscode.window.createOutputChannel('Shinobi .NET Studio: Templates');
}

/**
 * Runs dotnet in VS Code's language, as `readTemplates` does: in another one, each `dotnet new` rewrote the whole template cache.
 * Its output, shown under a translated message when it fails, is then in the wizard's language too.
 */
export function dotnet(args: string[], cwd: string): Promise<{ code: number; output: string }> {
    outputChannel().appendLine(`> dotnet ${args.join(' ')}`);
    return new Promise(resolve => {
        execFile('dotnet', args, { cwd, timeout: 300000, env: cliLanguageEnv(vscode.env?.language) }, (error, stdout, stderr) => {
            const result = { code: error ? 1 : 0, output: `${stdout}${stderr}` };
            outputChannel().appendLine(result.output);
            resolve(result);
        });
    });
}

/** The first lines of dotnet's output, for the error shown in the wizard */
function failure(what: string, result: { output: string }): string {
    const details = result.output.split(/\r?\n/).filter(line => line.trim()).slice(0, 6).join('\n');
    return `${what}${details ? `:\n${details}` : '.'}`;
}

/**
 * The project a file or folder belongs to: the one with the deepest directory containing it. `'dotnet'`: only C#, Visual Basic
 * and F# projects, for the features only they have (Properties, Code Cleanup, compile order): a docker-compose.dcproj next to the
 * .sln (Visual Studio puts it there) would otherwise own every file at the root.
 */
export function projectForPath(fileOrFolder: string, kind?: 'dotnet'): string | undefined {
    const projects = [...(SolutionService.getActiveSolution()?.projects.keys() ?? [])];
    return projects
        .filter(project => !kind || projectFileKind(project) === kind)
        .filter(project => {
            const relative = path.relative(path.dirname(project), fileOrFolder);
            return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
        })
        .sort((a, b) => path.dirname(b).length - path.dirname(a).length)[0];
}

function wizardTemplate(template: TemplateInfo, recent = false): WizardTemplate {
    const isSolution = template.type === 'solution';
    // The solution templates have no project name field: the wizard's solution name is their name
    return {
        id: template.identity,
        name: template.name,
        shortName: template.shortName,
        description: template.description,
        language: template.language,
        tags: template.tags,
        recent,
        defaultName: template.defaultName ?? (template.name.replace(/[^A-Za-z0-9]/g, '') || (isSolution ? 'Solution1' : '')),
        needsName: !isSolution && !!template.language,
        options: template.options,
    };
}

/** The language filter a new project wizard starts with: the one used last, C# at first as in Visual Studio; '' for all */
function projectLanguageFilter(): string {
    return globalState?.get<string>(PROJECT_LANGUAGE) ?? 'C#';
}

/** Remembers the language filter of a project the wizard created, for the next wizard (#195) */
export async function rememberProjectLanguage(language: string | undefined): Promise<void> {
    if (language !== undefined) {
        await globalState?.update(PROJECT_LANGUAGE, language);
    }
}

let cachedTemplates: TemplateInfo[] = [];

async function templates(): Promise<TemplateInfo[]> {
    const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
    // In VS Code's language, not the system's: dotnet writes the template names in the language it runs in
    cachedTemplates = await readTemplates(solutionPath ? path.dirname(solutionPath) : undefined, vscode.env.language);
    return cachedTemplates;
}

/** Data for the Add New Project wizard */
export async function newProjectWizard(solutionFolderPath?: string): Promise<WizardInit> {
    const solution = SolutionService.getActiveSolution();
    const solutionDir = solution ? path.dirname(solution.solutionPath) : '';
    const projectPaths = [...(solution?.projects.keys() ?? [])];
    const recent = globalState?.get<string[]>(RECENT_PROJECT_TEMPLATES) ?? [];

    // Each language's template is its own entry (console in C#, F# and Visual Basic); the wizard filters them by language (#195)
    const projectTemplates = (await templates()).filter(t => t.type === 'project')
        .map(template => wizardTemplate(template, recent.includes(template.identity)))
        .sort((a, b) => (recent.indexOf(a.id) + 1 || Infinity) - (recent.indexOf(b.id) + 1 || Infinity) || a.name.localeCompare(b.name));

    const framework = mostCommonFramework(await Promise.all(projectPaths.map(project => extractTargetFrameworks(project))));
    return {
        kind: 'project',
        title: solutionFolderPath ? `Add New Project to ${solutionFolderPath}` : 'Add New Project',
        templates: projectTemplates,
        location: defaultProjectLocation(solutionDir, projectPaths, ''),
        preferredValues: framework ? { framework } : {},
        language: projectLanguageFilter(),
    };
}

/** Data for "Create a New Project": a new solution, in the opened folder or the home folder */
export async function newSolutionWizard(): Promise<WizardInit> {
    const recent = globalState?.get<string[]>(RECENT_PROJECT_TEMPLATES) ?? [];
    const installed = await templates();
    // The solution template ("Blank Solution") makes the solution without a project; it comes first.
    // The solution filter template is a "Solution" too, but it needs a project to filter
    const solutionTemplates = installed.filter(t => t.type === 'solution' && t.shortName === 'sln')
        .map(template => wizardTemplate(template))
        .sort((a, b) => a.name.localeCompare(b.name));
    const projectTemplates = installed.filter(t => t.type === 'project')
        .map(template => wizardTemplate(template, recent.includes(template.identity)))
        .sort((a, b) => (recent.indexOf(a.id) + 1 || Infinity) - (recent.indexOf(b.id) + 1 || Infinity) || a.name.localeCompare(b.name));
    return {
        kind: 'project',
        title: t('Create a New Project'),
        templates: [...solutionTemplates, ...projectTemplates],
        location: upperCaseDrive(solutionWorkspaceFolder()?.uri.fsPath ?? os.homedir()),
        preferredValues: {},
        newSolution: true,
        language: projectLanguageFilter(),
    };
}

/** Creates the solution of "Create a New Project" and opens it: here if it is in the opened folder, else its folder */
export async function createNewSolution(
    request: { templateId: string; name: string; location?: string; solutionName?: string; sameDirectory?: boolean; values: Record<string, string | boolean> }
): Promise<string | undefined> {
    const template = cachedTemplates.find(t => t.identity === request.templateId);
    if (!template || !request.location) {
        return 'No template or location.';
    }
    const result = await createSolutionWithProject(template, request.name.trim(), request.location, request.solutionName ?? request.name, !!request.sameDirectory, request.values);
    if (!result.solutionPath) {
        return result.error;
    }
    const recent = globalState?.get<string[]>(RECENT_PROJECT_TEMPLATES) ?? [];
    await globalState?.update(RECENT_PROJECT_TEMPLATES, [template.identity, ...recent.filter(id => id !== template.identity)].slice(0, 5));

    const inWorkspace = (vscode.workspace.workspaceFolders ?? []).some(folder => {
        const relative = path.relative(folder.uri.fsPath, result.solutionPath!);
        return !relative.startsWith('..') && !path.isAbsolute(relative);
    });
    if (inWorkspace) {
        await SolutionService.openSolution(result.solutionPath);
        await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
    } else {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(path.dirname(result.solutionPath)));
    }
    return undefined;
}

/** Data for the Add New Item wizard for `folder` of `projectPath` */
export async function newItemWizard(folder: string, projectPath: string): Promise<WizardInit> {
    const language = projectLanguage(projectPath);
    const builtins: WizardTemplate[] = language === 'C#'
        ? BUILTIN_ITEMS.map(item => ({
            id: `${BUILTIN_PREFIX}${item.kind}`, name: item.label, description: t('An empty {0}', item.kind), language: 'C#',
            tags: ['Code'], defaultName: item.defaultName, needsName: true, options: [],
        }))
        : language === 'F#' ? fsharpBuiltins()
        : vbBuiltins();
    const builtinKinds = new Set<string>(BUILTIN_ITEMS.map(item => item.kind));
    const itemTemplates = (await templates())
        .filter(t => t.type === 'item' && (!t.language || t.language === language) && !builtinKinds.has(t.shortName))
        .map(template => wizardTemplate(template))
        .sort((a, b) => a.name.localeCompare(b.name));

    const namespace = await NamespaceService.calculateExpectedNamespace(path.join(folder, 'File.cs'), projectPath);
    return {
        kind: 'item',
        title: t('Add New Item to {0}', path.relative(path.dirname(path.dirname(projectPath)), folder) || path.basename(folder)),
        templates: [...builtins, ...itemTemplates],
        location: folder,
        preferredValues: namespace ? { namespace } : {},
    };
}

/** Visual Studio's F# items: source, signature and script files */
function fsharpBuiltins(): WizardTemplate[] {
    const shown = {
        fsSource: { name: t('Source File'), description: t('An F# source file: a module named after the file') },
        fsSignature: { name: t('Signature File'), description: t('An F# signature file (.fsi): put it above the source file it describes') },
        fsScript: { name: t('Script File'), description: t('An F# script (.fsx) to run with dotnet fsi; not compiled into the project') },
    };
    return FSHARP_ITEMS.map(item => ({
        id: `${BUILTIN_PREFIX}${item.kind}`, ...shown[item.kind], language: 'F#',
        tags: ['Code'], defaultName: item.defaultName, needsName: true, options: [],
    }));
}

/** Visual Studio's Visual Basic items: Class, Interface, Module, Code File (#195) */
function vbBuiltins(): WizardTemplate[] {
    // Class, Interface and Module are Visual Basic keywords, kept as the C# items keep theirs
    const shown = {
        vbClass: { name: 'Class', description: t('An empty {0}', 'class') },
        vbInterface: { name: 'Interface', description: t('An empty {0}', 'interface') },
        vbModule: { name: 'Module', description: t('An empty {0}', 'module') },
        vbCodeFile: { name: t('Code File'), description: t('An empty Visual Basic file') },
    };
    return VB_ITEMS.map(item => ({
        id: `${BUILTIN_PREFIX}${item.kind}`, ...shown[item.kind], language: 'VB',
        tags: ['Code'], defaultName: item.defaultName, needsName: true, options: [],
    }));
}

/** The templates of Add New Item on the solution or a solution folder: plain files, then the solution-level `dotnet new` items */
export async function solutionItemWizardTemplates(): Promise<WizardTemplate[]> {
    const shown = {
        text: { name: t('Text File'), description: t('An empty text file') },
        json: { name: t('JSON File'), description: t('An empty JSON file') },
    };
    const plain: WizardTemplate[] = PLAIN_FILES.map(file => ({
        id: `${BUILTIN_PREFIX}${file.kind}`, ...shown[file.kind], tags: ['General'],
        defaultName: file.defaultName, needsName: true, options: [],
    }));
    return [...plain, ...solutionItemTemplates(await templates()).map(template => wizardTemplate(template))];
}

/** The file a solution item will be written to in `folder`, to ask before it replaces one; undefined for an unknown template */
export function solutionItemPath(templateId: string, folder: string, name: string): string | undefined {
    const plain = PLAIN_FILES.find(file => `${BUILTIN_PREFIX}${file.kind}` === templateId);
    if (plain) {
        return path.join(folder, plainFileName(plain, name));
    }
    const template = cachedTemplates.find(t => t.identity === templateId);
    return template && solutionItemFile(template.shortName, folder, fs.existsSync);
}

/** Writes a solution item into `folder` (a plain file, or `dotnet new` of the template); `replace` overwrites a file that is there */
export async function createSolutionItemFile(
    templateId: string, folder: string, name: string, values: Record<string, string | boolean>, replace: boolean
): Promise<{ file?: string; error?: string }> {
    const plain = PLAIN_FILES.find(file => `${BUILTIN_PREFIX}${file.kind}` === templateId);
    if (plain) {
        const filePath = path.join(folder, plainFileName(plain, name));
        await fs.promises.writeFile(filePath, plain.content, { flag: replace ? 'w' : 'wx' });
        return { file: filePath };
    }
    const template = cachedTemplates.find(t => t.identity === templateId);
    const target = solutionItemPath(templateId, folder, name);
    if (!template || !target) {
        return { error: t('Unknown template.') };
    }
    const args = ['new', template.shortName, '-o', folder, ...optionArgs(template.options, values), ...(replace ? ['--force'] : [])];
    const result = await dotnet(args, folder);
    // looked for again: the SDK decides where some files go (the tool manifest)
    const written = solutionItemFile(template.shortName, folder, fs.existsSync);
    if (result.code !== 0 || !written || !fs.existsSync(written)) {
        return { error: failure(t('Adding {0} failed', template.name), result) };
    }
    return { file: written };
}

/** Creates the project and adds it to the solution (folder); returns an error message for the wizard */
export async function createProject(
    templateId: string, name: string, location: string, values: Record<string, string | boolean>, solutionFolderPath?: string
): Promise<string | undefined> {
    const solution = SolutionService.getActiveSolution();
    const template = cachedTemplates.find(t => t.identity === templateId);
    if (!solution || !template) {
        return 'No solution or template.';
    }
    const solutionDir = path.dirname(solution.solutionPath);
    if (!isValidProjectName(name)) {
        return `'${name}' is not a valid project name: use letters, digits, _ and .`;
    }
    if ([...solution.projects.keys()].some(project => path.parse(project).name.toLowerCase() === name.toLowerCase())) {
        return `The solution already has a project ${name}.`;
    }
    const projectDir = path.resolve(solutionDir, location);
    if (fs.existsSync(projectDir) && fs.readdirSync(projectDir).length > 0) {
        return `${location} exists and is not empty.`;
    }

    const projectDirExisted = fs.existsSync(projectDir);
    const args = ['new', template.shortName, '-n', name, '-o', projectDir, ...optionArgs(template.options, values)];
    if (template.language) {
        args.push('--language', template.language);
    }
    const result = await dotnet(args, solutionDir);
    const projectFile = findProjectFile(projectDir);
    if (result.code !== 0 || !projectFile) {
        removeCreated(projectDir, projectDirExisted);
        return failure(t('Creating {0} failed', name), result);
    }

    const recent = globalState?.get<string[]>(RECENT_PROJECT_TEMPLATES) ?? [];
    await globalState?.update(RECENT_PROJECT_TEMPLATES, [template.identity, ...recent.filter(id => id !== template.identity)].slice(0, 5));
    try {
        await solution.addProject(projectFile, solutionFolderPath);
    } catch (error) {
        log.error('Adding the new project to the solution failed:', error);
        return `${name} was created in ${location} but could not be added to the solution: ${error}`;
    }
    return undefined;
}

/** Takes back what a failed creation wrote into a folder that was missing or empty before, so the retry is not refused */
function removeCreated(dir: string, existedEmpty: boolean): void {
    try {
        if (existedEmpty) {
            for (const entry of fs.readdirSync(dir)) {
                fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
            }
        } else {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    } catch (error) {
        log.warn(`Could not clean up ${dir}:`, error);
    }
}

/** `dotnet new sln`: .slnx where the SDK has it (the wizard's choice), .sln with SDKs before 9.0.200 */
async function createSolutionFile(slnName: string, dir: string, format?: string) {
    let created = await dotnet(['new', 'sln', '-n', slnName, '-o', dir, '--format', format || 'slnx'], dir);
    if (created.code !== 0) {
        created = await dotnet(['new', 'sln', '-n', slnName, '-o', dir], dir);
    }
    const solutionPath = [`${slnName}.slnx`, `${slnName}.sln`]
        .map(file => path.join(dir, file)).find(file => fs.existsSync(file));
    return { created, solutionPath };
}

/**
 * Visual Studio's "Create a new project": a new solution (.slnx; .sln with SDKs before 9.0.200) with the
 * project from the template in it. Returns the solution file, or an error message for the wizard.
 */
export async function createSolutionWithProject(
    template: TemplateInfo, name: string, location: string, solutionName: string, sameDirectory: boolean, values: Record<string, string | boolean>
): Promise<{ error?: string; solutionPath?: string }> {
    if (!isValidProjectName(name)) {
        return { error: t("'{0}' is not a valid project name: use letters, digits, _ and .", name) };
    }
    if (!sameDirectory && (!solutionName.trim() || /[\\/:*?"<>|]/.test(solutionName))) {
        return { error: t("'{0}' is not a valid solution name.", solutionName) };
    }
    // "Blank Solution": the solution template makes the solution only. As a "project" it created a second
    // solution, findProjectFile found no project there and the undo then removed the whole folder
    if (template.type === 'solution') {
        const slnName = sameDirectory ? name : solutionName.trim() || name;
        const { solutionDir } = solutionLayout(location, name, solutionName.trim() || name, sameDirectory);
        if (fs.existsSync(solutionDir) && fs.readdirSync(solutionDir).length > 0) {
            return { error: t('{0} exists and is not empty.', solutionDir) };
        }
        const solutionDirExisted = fs.existsSync(solutionDir);
        fs.mkdirSync(solutionDir, { recursive: true });
        const file = await createSolutionFile(slnName, solutionDir, String(values.format ?? ''));
        if (!file.solutionPath) {
            removeCreated(solutionDir, solutionDirExisted);
            return { error: failure(t('Creating the solution failed'), file.created) };
        }
        return { solutionPath: file.solutionPath };
    }

    const { solutionDir, projectDir } = solutionLayout(location, name, solutionName.trim() || name, sameDirectory);
    if (fs.existsSync(solutionDir) && fs.readdirSync(solutionDir).length > 0) {
        return { error: t('{0} exists and is not empty.', solutionDir) };
    }
    const solutionDirExisted = fs.existsSync(solutionDir);
    fs.mkdirSync(solutionDir, { recursive: true });
    // A failure below takes back what was written: the retry would be refused ("exists and is not empty")
    const undo = () => removeCreated(solutionDir, solutionDirExisted);

    const slnName = sameDirectory ? name : solutionName.trim();
    const solution = await createSolutionFile(slnName, solutionDir);
    if (!solution.solutionPath) {
        undo();
        return { error: failure(t('Creating the solution failed'), solution.created) };
    }
    const solutionPath = solution.solutionPath;

    const args = ['new', template.shortName, '-n', name, '-o', projectDir, ...optionArgs(template.options, values)];
    if (template.language) {
        args.push('--language', template.language);
    }
    const result = await dotnet(args, solutionDir);
    const projectFile = findProjectFile(projectDir);
    if (result.code !== 0 || !projectFile) {
        undo();
        return { error: failure(t('Creating {0} failed', name), result) };
    }
    const added = await keepSolutionTextStyle(solutionPath, () => dotnet(['sln', solutionPath, 'add', projectFile], solutionDir));
    if (added.code !== 0) {
        undo();
        return { error: failure(t('Adding {0} to {1} failed', name, path.basename(solutionPath)), added) };
    }
    return { solutionPath };
}

/** All files below `folder` (readdir's `recursive` needs Node 20, older VS Code versions run Node 16/18) */
function listFiles(folder: string): string[] {
    if (!fs.existsSync(folder)) {
        return [];
    }
    return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
        const entryPath = path.join(folder, entry.name);
        return entry.isDirectory() ? listFiles(entryPath) : entry.isFile() ? [entryPath] : [];
    });
}

/**
 * Creates the item in `folder`. Built-in items are written directly; `dotnet new` templates run in the folder,
 * and their C# files get the folder's namespace unless the template took one.
 */
export async function createItem(
    templateId: string, folder: string, name: string, projectPath: string, values: Record<string, string | boolean>
): Promise<{ file?: string; files?: string[]; error?: string }> {
    const fsharp = FSHARP_ITEMS.find(item => `${BUILTIN_PREFIX}${item.kind}` === templateId);
    if (fsharp) {
        const fileName = name.toLowerCase().endsWith(fsharp.extension) ? name : `${name}${fsharp.extension}`;
        const problem = itemNameProblem(fileName);
        if (problem) {
            return { error: problem };
        }
        const filePath = path.join(folder, fileName);
        if (fs.existsSync(filePath)) {
            return { error: t('{0} already exists.', fileName) };
        }
        await fs.promises.writeFile(filePath, fsharpItemContent(fsharp.kind, path.parse(fileName).name));
        return { file: filePath, files: [filePath] };
    }
    const vb = VB_ITEMS.find(item => `${BUILTIN_PREFIX}${item.kind}` === templateId);
    if (vb) {
        const fileName = name.toLowerCase().endsWith(vb.extension) ? name : `${name}${vb.extension}`;
        const typeName = path.parse(fileName).name;
        const problem = itemNameProblem(fileName);
        if (problem) {
            return { error: problem };
        }
        if (vb.kind !== 'vbCodeFile' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(typeName)) {
            return { error: t("'{0}' is not a valid type name.", typeName) };
        }
        const filePath = path.join(folder, fileName);
        if (fs.existsSync(filePath)) {
            return { error: t('{0} already exists.', fileName) };
        }
        await fs.promises.writeFile(filePath, vbItemContent(vb.kind, typeName));
        return { file: filePath, files: [filePath] };
    }
    if (templateId.startsWith(BUILTIN_PREFIX)) {
        const kind = BUILTIN_ITEMS.find(item => `${BUILTIN_PREFIX}${item.kind}` === templateId)!.kind;
        const fileName = /\.cs$/i.test(name) ? name : `${name}.cs`;
        const filePath = path.join(folder, fileName);
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(path.parse(fileName).name)) {
            return { error: t("'{0}' is not a valid type name.", path.parse(fileName).name) };
        }
        if (fs.existsSync(filePath)) {
            return { error: t('{0} already exists.', fileName) };
        }
        const namespace = await NamespaceService.calculateExpectedNamespace(filePath, projectPath) ?? path.parse(projectPath).name;
        await fs.promises.writeFile(filePath, builtinItemContent(kind, path.parse(fileName).name, namespace));
        return { file: filePath, files: [filePath] };
    }

    const template = cachedTemplates.find(t => t.identity === templateId);
    if (!template) {
        return { error: t('Unknown template.') };
    }
    const before = new Set(listFiles(folder));
    const args = ['new', template.shortName, '-o', folder, ...optionArgs(template.options, values)];
    if (template.language) {
        args.push('-n', itemBaseName(name), '--language', template.language);
    }
    const result = await dotnet(args, folder);
    if (result.code !== 0) {
        return { error: failure(t('Adding {0} failed', template.name), result) };
    }

    const created = listFiles(folder).filter(file => !before.has(file));
    if (!template.options.some(option => option.name === 'namespace')) {
        for (const file of created.filter(file => file.endsWith('.cs'))) {
            const namespace = await NamespaceService.calculateExpectedNamespace(file, projectPath);
            if (namespace) {
                await fs.promises.writeFile(file, replaceNamespace(await fs.promises.readFile(file, 'utf8'), namespace));
            }
        }
    }
    return { file: created.find(file => /\.(razor|cshtml)$/i.test(file)) ?? created.find(file => file.endsWith('.cs')) ?? created[0], files: created };
}
