import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';
import { isUrl, readServiceReference, ServiceReference } from '../../services/serviceReferences/connectedService';
import {
    applySettings, isHttpUrl, isValidNamespace, packageIdentity, referenceLabel, ReusableReference, ServiceReferenceSettings, settingsFromOptions,
} from '../../services/serviceReferences/serviceReferenceOptions';
import { generate, projectFor } from '../../services/serviceReferences/serviceReferenceService';
import { ProjectItemsService } from '../../services/project/items/projectItemsService';
import { projectOutputDir } from '../../services/serviceReferences/projectOutput';
import { serviceReferencesOutput } from '../../services/serviceReferences/output';
import { runDotnet } from '../../services/tools/dotnetTools';
import { ServiceReferenceConfigInit, ServiceReferenceConfigMessage, ServiceReferenceConfigRequest } from '../../types/serviceReferenceConfig';

const log = logger('ServiceReferenceConfig');

/** The WCF client packages: the generated code needs them, they hold no service types to reuse */
const WCF_PACKAGE = /^System\.ServiceModel\./i;

/** The package references of a project with their versions: MSBuild's evaluation (central versions too), else the project file */
async function packagesOf(projectPath: string, projectXml: string): Promise<{ id: string; version: string }[]> {
    const evaluated = await ProjectItemsService.instance.evaluatePackages(projectPath).catch(() => undefined);
    if (evaluated) {
        return evaluated.references.map(reference => ({ id: reference.id, version: reference.version }));
    }
    return [...projectXml.matchAll(/<PackageReference\b([^>]*)>/gi)].flatMap(match => {
        const id = /\bInclude\s*=\s*"([^"]+)"/i.exec(match[1])?.[1];
        return id ? [{ id, version: /\bVersion\s*=\s*"([^"]*)"/i.exec(match[1])?.[1] ?? '' }] : [];
    });
}

function readProject(projectPath: string): string {
    try {
        return fs.readFileSync(projectPath, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    } catch {
        return '';
    }
}

/** The assembly name of a project: its `<AssemblyName>` when it is plain text, else the project file's name */
function assemblyName(projectFile: string): string {
    const name = /<AssemblyName>\s*([^<$]+?)\s*<\/AssemblyName>/i.exec(readProject(projectFile))?.[1];
    return name ?? path.basename(projectFile).replace(/\.(cs|vb|fs)proj$/i, '');
}

/** The project references of a project file, by their full paths */
function projectReferences(projectPath: string, projectXml: string): string[] {
    return [...projectXml.matchAll(/<ProjectReference\b[^>]*?\bInclude\s*=\s*"([^"]+)"/gi)]
        .map(match => path.resolve(path.dirname(projectPath), match[1].replace(/[\\/]/g, path.sep)));
}

/** What a build reads: code, project files and MSBuild imports (not what a build or Finish writes: bin, obj, Connected Services) */
const SOURCE = /\.(cs|vb|fs|csproj|vbproj|fsproj|props|targets|resx)$/i;
const NOT_SOURCES = new Set(['bin', 'obj', '.git', '.vs', 'node_modules', 'Connected Services']);

function newestSource(dir: string): number {
    let newest = 0;
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return 0;
    }
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!NOT_SOURCES.has(entry.name)) {
                newest = Math.max(newest, newestSource(full));
            }
        } else if (SOURCE.test(entry.name)) {
            try {
                newest = Math.max(newest, fs.statSync(full).mtimeMs);
            } catch {
                // gone meanwhile
            }
        }
    }
    return newest;
}

/**
 * Whether dotnet-svcutil would reuse types from an old build: in `outputDir` the assembly of the project or of a project it
 * references is missing, or older than that project's sources (each against its own: with reference assemblies a referenced
 * project's change copies its assembly but leaves the project's own as it was)
 */
export function buildOutputStale(projectPath: string, outputDir: string): boolean {
    const projects = [projectPath, ...projectReferences(projectPath, readProject(projectPath))];
    return projects.some(project => {
        let built: number;
        try {
            built = fs.statSync(path.join(outputDir, `${assemblyName(project)}.dll`)).mtimeMs;
        } catch {
            return true;
        }
        return newestSource(path.dirname(project)) > built;
    });
}

const sameIdentity = (a: string, b: string) => a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();

/**
 * Visual Studio's "Referenced assemblies" list: the project's packages (`Id, {Id, Version}`) and project references (their
 * assembly in `outputDir`, the project's build output: what Visual Studio writes into `references` and what
 * `dotnet-svcutil --update` matches; it does not reuse types from a project file's path), plus what the reference lists already
 */
export async function reusableReferences(projectPath: string, stored: readonly string[], outputDir: string): Promise<ReusableReference[]> {
    const projectXml = readProject(projectPath);
    const list: ReusableReference[] = [];
    for (const p of await packagesOf(projectPath, projectXml)) {
        if (!WCF_PACKAGE.test(p.id) && p.version) {
            list.push({ identity: packageIdentity(p.id, p.version), label: p.id, kind: 'package' });
        }
    }
    for (const full of projectReferences(projectPath, projectXml)) {
        list.push({ identity: path.join(outputDir, `${assemblyName(full)}.dll`), label: path.basename(full).replace(/\.(cs|vb|fs)proj$/i, ''), kind: 'project' });
    }
    for (const identity of stored) {
        if (!list.some(r => sameIdentity(r.identity, identity))) {
            list.push({ identity, label: referenceLabel(identity), kind: 'other' });
        }
    }
    return list;
}

/**
 * The stored references as the list names them: a referenced project's file (as `dotnet-svcutil -r` writes it) becomes the
 * project's assembly, an identity written with other spacing the list's
 */
export function storedAsListed(projectPath: string, stored: readonly string[], list: readonly ReusableReference[], outputDir: string): string[] {
    const projects = projectReferences(projectPath, readProject(projectPath));
    return stored.map(identity => {
        const project = /\.(cs|vb|fs)proj$/i.test(identity) ? projects.find(p => sameIdentity(p, path.resolve(path.dirname(projectPath), identity))) : undefined;
        const listed = project ? path.join(outputDir, `${assemblyName(project)}.dll`) : identity;
        return list.find(r => sameIdentity(r.identity, listed))?.identity ?? listed;
    });
}

/** The problem with the dialog's values, if any; a file address is resolved against the reference's folder */
export function settingsProblem(settings: ServiceReferenceSettings, folder: string): string | undefined {
    const address = settings.address.trim();
    if (!address) {
        return t('Enter the address of the service description (WSDL).');
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(address) && !isHttpUrl(address)) {
        return t('Enter an http(s) URL');
    }
    if (!isHttpUrl(address) && !fs.existsSync(path.resolve(folder, address))) {
        return t('{0} does not exist.', address);
    }
    if (!isValidNamespace(settings.namespace)) {
        return t('Not a valid namespace');
    }
    return undefined;
}

/** The reference with the dialog's values; a WSDL file inside the reference's folder is kept by its relative path */
export function configuredReference(reference: ServiceReference, settings: ServiceReferenceSettings): ServiceReference {
    let address = settings.address.trim();
    if (!isUrl(address)) {
        const full = path.resolve(reference.folder, address);
        const relative = path.relative(reference.folder, full);
        address = !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : full;
    }
    return { ...reference, options: { ...applySettings(reference.options, { ...settings, address }) } as ServiceReference['options'] };
}

const open = new Map<string, vscode.WebviewPanel>();

/** Builds the project when its build output is missing or old (reuse reads it); false when the build failed. Shown in the output. */
async function buildFirst(projectPath: string, outputDir: string): Promise<boolean> {
    if (!buildOutputStale(projectPath, outputDir)) {
        return true;
    }
    const name = path.basename(projectPath, path.extname(projectPath));
    const out = serviceReferencesOutput();
    out.appendLine(`Building ${name} first: dotnet-svcutil reuses types from its build output, which is missing or older than its sources...`);
    const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: t('Building {0}...', name) },
        () => runDotnet(['build', projectPath], path.dirname(projectPath)));
    out.appendLine(result.output);
    return result.code === 0;
}

/** Visual Studio's Configure Service Reference on a WCF reference in Connected Services: a form in an editor tab */
export function openServiceReferenceConfig(extensionUri: vscode.Uri, folder: string): void {
    const existing = open.get(folder);
    if (existing) {
        existing.reveal();
        return;
    }
    const projectPath = projectFor(folder);
    if (!projectPath) {
        return;
    }
    let reference: ServiceReference;
    try {
        reference = readServiceReference(folder);
    } catch (error) {
        log.error('Cannot read service reference:', error);
        vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
        return;
    }

    const title = t('Configure Service Reference: {0}', reference.name);
    const panel = vscode.window.createWebviewPanel('shinobi.serviceReferenceConfig', title, vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
    });
    open.set(folder, panel);
    panel.onDidDispose(() => open.delete(folder));
    panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, panel.webview, title, 'service-reference-view');
    // The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false
    const webview = panel.webview;
    const post = (message: ServiceReferenceConfigMessage) => webview.postMessage(message);
    let running = false;
    let outputDir: string | undefined;
    const projectName = path.basename(projectPath, path.extname(projectPath));

    panel.webview.onDidReceiveMessage(async (message: ServiceReferenceConfigRequest) => {
        switch (message.type) {
            case 'ready': {
                try {
                    // Read again: the file may have changed since the menu was opened (an Update, an edit by hand)
                    reference = readServiceReference(folder);
                    const stored = settingsFromOptions(reference.options);
                    outputDir = await projectOutputDir(projectPath);
                    const reusable = await reusableReferences(projectPath, storedAsListed(projectPath, stored.references, [], outputDir), outputDir);
                    const init: ServiceReferenceConfigInit = {
                        name: reference.name,
                        projectName: path.basename(projectPath, path.extname(projectPath)),
                        settings: { ...stored, references: storedAsListed(projectPath, stored.references, reusable, outputDir) },
                        reusable,
                    };
                    await post({ type: 'init', payload: init });
                } catch (error) {
                    log.error('Reading the service reference failed:', error);
                    await post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
                }
                break;
            }
            case 'browse': {
                const picked = await vscode.window.showOpenDialog({
                    canSelectMany: false, openLabel: t('Select'), defaultUri: vscode.Uri.file(folder),
                    filters: { [t('Service descriptions')]: ['wsdl', 'xml'], [t('All files')]: ['*'] },
                });
                if (picked?.[0]) {
                    await post({ type: 'browsed', path: picked[0].fsPath });
                }
                break;
            }
            case 'save': {
                if (running) {
                    break; // Enter twice would run svcutil twice
                }
                const problem = settingsProblem(message.settings, folder);
                if (problem) {
                    await post({ type: 'error', message: problem });
                    break;
                }
                running = true;
                await post({ type: 'busy', busy: true });
                try {
                    const configured = configuredReference(reference, message.settings);
                    if (configured.options.typeReuseMode !== 'None' && !await buildFirst(projectPath, outputDir ??= await projectOutputDir(projectPath))) {
                        await post({ type: 'error', message: t('Building {0} failed; nothing was generated. The output "Shinobi .NET Studio: Service References" shows the errors.', projectName) });
                        running = false;
                        await post({ type: 'busy', busy: false });
                        break;
                    }
                    const generated = await generate(projectPath, configured, 'Updating');
                    if (generated) {
                        panel.dispose();
                        return;
                    }
                    // undefined: not started (the dotnet-svcutil install declined, no target framework), which was said already
                    if (generated === false) {
                        await post({ type: 'error', message: t('Updating service reference {0} failed.', reference.name) + ' ' + t('The output "Shinobi .NET Studio: Service References" shows why; nothing was changed.') });
                    }
                } catch (error) {
                    log.error('Configuring the service reference failed:', error);
                    await post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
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
