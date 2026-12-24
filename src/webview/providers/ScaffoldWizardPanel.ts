import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { ScaffoldInit, ScaffoldWizardMessage, ScaffoldWizardRequest } from '../../types/scaffolding';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';
import { CODEGENERATOR_TOOL, IDENTITY_FILES, availableScaffolders, providerOf } from '../../services/scaffolding/scaffolders';
import { folderNamespace, newDbContextName, projectFeatures, projectSources, scanProjectTypes, usesRazorPages } from '../../services/scaffolding/projectTypes';
import { findUnregisteredIdentityContext } from '../../services/scaffolding/identityRegistration';
import { NamespaceService } from '../../services/code/namespaceService';
import { ScaffoldDeps, relativeFolder, runScaffold } from '../../services/scaffolding/scaffoldService';
import { ensureTool } from '../../services/tools/toolInstallOffer';
import { runProcess } from '../../services/tools/dotnetTools';
import { SolutionService } from '../../services/solution/solutionService';
import { ProjectItemsService } from '../../services/project/items/projectItemsService';
import { PackageBrowseService } from '../../services/nuget/packageBrowseService';
import { PackageOperationsService } from '../../services/nuget/packageOperationsService';
import { changePackageVersions } from '../../services/nuget/centralPackageOperations';
import { DebugConfigService } from '../../services/debug/debugConfigService';

const log = logger('ScaffoldWizard');

let output: vscode.OutputChannel | undefined;
const scaffoldingOutput = () => output ??= vscode.window.createOutputChannel('Shinobi .NET Studio: Scaffolding');

/** The package references of a project: MSBuild's evaluation, else what its project file lists */
async function packagesOf(projectPath: string): Promise<{ id: string; version: string }[]> {
    const evaluated = await ProjectItemsService.instance.evaluatePackages(projectPath).catch(() => undefined);
    if (evaluated) {
        return evaluated.references.map(reference => ({ id: reference.id, version: reference.version }));
    }
    try {
        return [...fs.readFileSync(projectPath, 'utf8').matchAll(/<PackageReference\b([^>]*)>/gi)].flatMap(match => {
            const id = /\bInclude\s*=\s*"([^"]+)"/i.exec(match[1])?.[1];
            return id ? [{ id, version: /\bVersion\s*=\s*"([^"]*)"/i.exec(match[1])?.[1] ?? '' }] : [];
        });
    } catch {
        return [];
    }
}

const readText = (file: string) => {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return '';
    }
};

/** The projects a project references, directly or through others */
function referencedProjects(projectPath: string): string[] {
    const seen = new Set<string>([projectPath]);
    const queue = [projectPath];
    while (queue.length > 0) {
        const current = queue.shift()!;
        let content = '';
        try {
            content = fs.readFileSync(current, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
        } catch {
            continue;
        }
        for (const match of content.matchAll(/<ProjectReference\b[^>]*?\bInclude\s*=\s*"([^"]+)"/g)) {
            const reference = path.resolve(path.dirname(current), match[1].replace(/[\\/]/g, path.sep));
            if (!seen.has(reference)) {
                seen.add(reference);
                queue.push(reference);
            }
        }
    }
    seen.delete(projectPath);
    return [...seen];
}

export const scaffoldDeps: ScaffoldDeps = {
    ensureTool: async projectDir => !!await ensureTool({
        packageId: CODEGENERATOR_TOOL,
        cwd: projectDir,
        question: t("Scaffolding needs the dotnet-aspnet-codegenerator tool. Installing it for the repository adds it to the repository's tool manifest (dotnet-tools.json), so the whole team gets the same version."),
        output: scaffoldingOutput,
    }),
    ask: async (message, detail, button) => await vscode.window.showWarningMessage(message, { modal: true, detail }, button) === button,
    progress: (title, task) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, task)),
    // As Add New Item: MSBuild's RootNamespace and the folders; without the solution's project, the project file's
    namespaceOf: async (projectPath, folder) => await NamespaceService.calculateExpectedNamespace(path.join(folder, 'File.cs'), projectPath).catch(() => null)
        ?? folderNamespace(projectPath, readText(projectPath), folder),
    projectPackages: packagesOf,
    referencedProjectPackages: async projectPath => (await Promise.all(referencedProjects(projectPath).map(packagesOf))).flat(),
    framework: async projectPath => (await DebugConfigService.extractTargetFrameworks(projectPath))[0],
    versions: async id => {
        const details = await PackageBrowseService.getPackageDetails(id);
        return details ? [...(details.versions ?? []), details.currentVersion].filter(Boolean) : [];
    },
    installPackages: async (projectPath, packages) => {
        const withVersion = packages.filter((p): p is { id: string; version: string } => !!p.version);
        const results = [];
        if (withVersion.length > 0) {
            // As the NuGet manager installs: Central Package Management, version properties
            const outcome = await changePackageVersions(withVersion.map(p => ({ ...p, projects: [projectPath] })), 'shared');
            if (outcome.cancelled) {
                return [{ success: false, message: t('Cancelled: the packages were not added.') }];
            }
            results.push(...outcome.results);
        }
        for (const p of packages.filter(p => !p.version)) {
            results.push(await PackageOperationsService.installPackage({ projectPath, packageId: p.id }));
        }
        return results;
    },
    dotnet: (args, cwd) => runProcess('dotnet', args, cwd, { DOTNET_CLI_TELEMETRY_OPTOUT: '1' }),
    log: text => { if (text.trim()) { scaffoldingOutput().appendLine(text.trimEnd()); } },
    exists: file => fs.existsSync(file),
    readText: file => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } },
    writeText: async (file, text) => { await fs.promises.writeFile(file, text, 'utf8'); },
    move: async (from, to) => {
        await fs.promises.mkdir(path.dirname(to), { recursive: true });
        await fs.promises.rename(from, to);
        // The generator's folder, empty once its files moved
        await fs.promises.rmdir(path.dirname(from)).catch(() => undefined);
    },
    open: async file => { await vscode.window.showTextDocument(vscode.Uri.file(file)); },
    refresh: async projectPath => {
        const project = SolutionService.getActiveSolution()?.getProject(projectPath);
        if (project) {
            await project.reevaluateItems();
        } else {
            ProjectItemsService.instance.invalidate(projectPath);
        }
    },
    unregisteredIdentityContext: async projectPath => {
        const sources = projectSources(projectPath);
        if (!sources.some(source => source.text.includes('AddEntityFrameworkStores'))) {
            return undefined;
        }
        const packages = [...await packagesOf(projectPath), ...await scaffoldDeps.referencedProjectPackages(projectPath)];
        return findUnregisteredIdentityContext(sources, readText(path.join(path.dirname(projectPath), 'appsettings.json')), packages.map(p => p.id));
    },
};

async function wizardInit(projectPath: string, folder: string): Promise<ScaffoldInit> {
    const types = scanProjectTypes(projectPath);
    let content = '';
    try {
        content = fs.readFileSync(projectPath, 'utf8');
    } catch {
        // the name falls back to the project's
    }
    const packages = [...await packagesOf(projectPath), ...await scaffoldDeps.referencedProjectPackages(projectPath)];
    return {
        projectName: path.basename(projectPath, path.extname(projectPath)),
        folder: relativeFolder(projectPath, folder),
        scaffolders: availableScaffolders(projectFeatures(path.dirname(projectPath))),
        models: types.models,
        dbContexts: types.dbContexts,
        newDbContextName: newDbContextName(projectPath, content),
        provider: providerOf(packages.map(p => p.id)) ?? 'sqlserver',
        identityFiles: IDENTITY_FILES,
        usesRazorPages: usesRazorPages(path.dirname(projectPath)),
    };
}

/** Visual Studio's Add > New Scaffolded Item... on a web project or one of its folders: a wizard in an editor tab */
export function openScaffoldWizard(extensionUri: vscode.Uri, projectPath: string, folder: string): void {
    const projectName = path.basename(projectPath, path.extname(projectPath));
    const title = t('Add New Scaffolded Item: {0}', path.basename(folder) || projectName);
    const panel = vscode.window.createWebviewPanel('shinobi.scaffoldWizard', title, vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
    });
    // The webview itself: `panel.webview` throws once the tab is closed (during a run), `postMessage` on it answers false
    const webview = panel.webview;
    webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, webview, title, 'scaffold-wizard', true);
    const post = (message: ScaffoldWizardMessage) => webview.postMessage(message);
    let running = false;
    webview.onDidReceiveMessage(async (message: ScaffoldWizardRequest) => {
        switch (message.type) {
            case 'ready':
                try {
                    await post({ type: 'init', payload: await wizardInit(projectPath, folder) });
                } catch (error) {
                    log.error('Reading the project failed:', error);
                    await post({ type: 'error', message: String(error) });
                }
                break;
            case 'create': {
                if (running) {
                    break; // Enter twice would run the generator twice
                }
                running = true;
                await post({ type: 'busy', busy: true });
                try {
                    const outcome = await runScaffold(projectPath, folder, message.request, scaffoldDeps);
                    if (outcome.kind === 'done') {
                        panel.dispose();
                        return;
                    }
                    if (outcome.kind === 'error') {
                        await post({ type: 'error', message: outcome.message });
                    }
                } catch (error) {
                    log.error('Scaffolding failed:', error);
                    await post({ type: 'error', message: String(error) });
                }
                running = false;
                await post({ type: 'busy', busy: false });
                break;
            }
            case 'cancel':
                panel.dispose();
                break;
        }
    });
}
