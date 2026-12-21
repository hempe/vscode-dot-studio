import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { PublishInit, PublishMessage, PublishRequest } from '../../types/publish';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';
import {
    applySettings, defaultFolderSettings, folderProfileXml, listProfiles, newProfileName, profileNameProblem, profilesFolder, PublishProfile, publishDirOf, publishDirOverride, clearPublishFolder,
    applyContainerSettings, containerArchiveFile, containerImageName, containerProfileName, containerProfileXml, CONTAINER_RUNTIMES, defaultContainerRepository,
    defaultContainerSettings, isConsoleProject, needsContainerSupport, publishConfiguration,
} from '../../services/build/publish/publishProfiles';
import { setProperty as setProjectProperty, isRefusal } from '../../parsers/projectPropertyWriter';
import { BuildConfiguration } from '../../services/build/buildConfiguration';
import { DebugConfigService } from '../../services/debug/debugConfigService';
import { createDotnetTask, DOTNET_TASK_TYPE } from '../../services/build/dotnetTaskProvider';
import { runTask } from '../../services/build/runTask';
import { t } from '../../core/i18n';

const log = logger('PublishPanel');

/** Target runtimes Visual Studio offers for Folder profiles, besides "Portable" */
const RUNTIMES = ['win-x64', 'win-x86', 'win-arm64', 'osx-x64', 'osx-arm64', 'linux-x64', 'linux-arm64', 'linux-musl-x64', 'linux-musl-arm64'];
const LAST_PUBLISHED_KEY = 'shinobi.publish.lastPublished';

/** This machine's runtime identifier, e.g. linux-x64 */
function hostRuntime(): string {
    const os = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'osx' : 'linux';
    return `${os}-${process.arch === 'ia32' ? 'x86' : process.arch}`;
}

/** Visual Studio's Publish page for a project, in an editor tab */
export class PublishPanel {
    static extensionUri: vscode.Uri | undefined;
    /** Workspace state: when each profile was last published */
    static state: vscode.Memento | undefined;
    private static readonly open = new Map<string, PublishPanel>();

    /** Opens (or shows) the Publish tab of a project */
    static show(projectPath: string): void {
        const existing = this.open.get(projectPath);
        if (existing) {
            existing.panel.reveal();
            return;
        }
        if (!this.extensionUri) {
            log.error('PublishPanel.extensionUri is not set');
            return;
        }
        this.open.set(projectPath, new PublishPanel(projectPath, this.extensionUri));
    }

    private readonly panel: vscode.WebviewPanel;
    private readonly projectName: string;

    private constructor(private readonly projectPath: string, extensionUri: vscode.Uri) {
        this.projectName = path.basename(projectPath, path.extname(projectPath));
        const title = t('Publish: {0}', this.projectName);
        this.panel = vscode.window.createWebviewPanel('shinobi.publish', title, vscode.ViewColumn.Active, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
        });
        this.panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, this.panel.webview, title, 'publish-view');
        this.panel.onDidDispose(() => PublishPanel.open.delete(projectPath));
        this.panel.webview.onDidReceiveMessage((request: PublishRequest) => this.handle(request).catch(error => {
            log.error(`${request.type} failed:`, error);
            void this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
        }));
    }

    private post(message: PublishMessage): Thenable<boolean> {
        return this.panel.webview.postMessage(message);
    }

    private profile(name: string): PublishProfile {
        const profile = listProfiles(this.projectPath).find(p => p.name === name);
        if (!profile) {
            throw new Error(t('The publish profile {0} no longer exists.', name));
        }
        return profile;
    }

    private projectXml(): string {
        try {
            return fs.readFileSync(this.projectPath, 'utf8');
        } catch {
            return '';
        }
    }

    /** The Directory.Build.props files that apply to the project, nearest first */
    private buildProps(): string[] {
        const found: string[] = [];
        for (let dir = path.dirname(this.projectPath); ; dir = path.dirname(dir)) {
            const file = path.join(dir, 'Directory.Build.props');
            if (fs.existsSync(file)) {
                found.push(fs.readFileSync(file, 'utf8'));
            }
            if (path.dirname(dir) === dir) {
                return found;
            }
        }
    }

    private defaultRepository(): string {
        return defaultContainerRepository(this.projectPath, this.projectXml());
    }

    /** The .tar.gz a container profile writes, if it writes one */
    private archiveFile(profile: PublishProfile): string | undefined {
        const output = profile.container?.archiveOutputPath;
        return output ? containerArchiveFile(this.projectPath, output, profile.container?.repository || this.defaultRepository()) : undefined;
    }

    /**
     * A console project builds no image without EnableSdkContainerSupport: offers to add it to the project file. False when
     * the user declined (or the project file can't take it)
     */
    private async ensureContainerSupport(): Promise<boolean> {
        const xml = this.projectXml();
        if (!needsContainerSupport(xml, this.buildProps())) {
            return true;
        }
        const add = t('Add and Publish');
        const choice = await vscode.window.showInformationMessage(
            t('{0} is not a web project: the .NET SDK builds a container image for it only with <EnableSdkContainerSupport>true</EnableSdkContainerSupport> in the project file. Add it?', this.projectName),
            { modal: true }, add);
        if (choice !== add) {
            return false;
        }
        const refused = () => void vscode.window.showErrorMessage(t('Could not add EnableSdkContainerSupport to {0}; add it to the project file by hand.', path.basename(this.projectPath)));
        const result = setProjectProperty(xml, 'EnableSdkContainerSupport', 'true');
        if (isRefusal(result.outcome)) {
            refused();
            return false;
        }
        try {
            await fs.promises.writeFile(this.projectPath, result.text, 'utf8');
        } catch (error) {
            // A read-only project file (a lock, file permissions): the same message as for a layout it can't take
            log.warn(`Could not write ${this.projectPath}:`, error);
            refused();
            return false;
        }
        return true;
    }

    private lastPublished(): Record<string, string> {
        return PublishPanel.state?.get<Record<string, string>>(LAST_PUBLISHED_KEY) ?? {};
    }

    private async init(selected?: string): Promise<void> {
        const frameworks = await DebugConfigService.extractTargetFrameworks(this.projectPath);
        const lastPublished = this.lastPublished();
        const defaultRepository = this.defaultRepository();
        const payload: PublishInit = {
            projectName: this.projectName,
            profiles: listProfiles(this.projectPath).map(profile => {
                const archiveFile = this.archiveFile(profile);
                return {
                    name: profile.name,
                    target: profile.target,
                    settings: profile.settings,
                    publishFolder: archiveFile ? path.dirname(archiveFile) : publishDirOf(this.projectPath, profile.settings.publishDir),
                    lastPublished: lastPublished[profile.path],
                    ...(profile.container ? { container: profile.container, image: containerImageName(profile.container, defaultRepository) } : {}),
                    ...(archiveFile ? { archiveFile } : {}),
                };
            }),
            selected,
            configurations: [...BuildConfiguration.available],
            frameworks,
            runtimes: RUNTIMES,
            hostRuntime: hostRuntime(),
            newProfile: defaultFolderSettings(frameworks[0]),
            containerRuntimes: CONTAINER_RUNTIMES,
            newContainer: defaultContainerSettings(),
            defaultRepository,
        };
        await this.post({ type: 'init', payload });
    }

    private async handle(request: PublishRequest): Promise<void> {
        switch (request.type) {
            case 'ready':
                await this.init();
                break;

            case 'publish': {
                const profile = this.profile(request.profile);
                if (profile.target === 'Dockerfile') {
                    throw new Error(t('This profile builds the image from a Dockerfile with Visual Studio\'s container tools, which dotnet publish can\'t do. Publish it from Visual Studio, or build the image with docker build or podman build.'));
                }
                if (profile.target === 'Container' && !await this.ensureContainerSupport()) {
                    break;
                }
                await this.post({ type: 'publishing', profile: profile.name });
                const xml = await fs.promises.readFile(profile.path, 'utf8');
                const publishDir = profile.target === 'Folder' ? publishDirOverride(xml, path.dirname(this.projectPath)) : undefined;
                const configuration = publishConfiguration(xml);
                // dotnet publish ignores DeleteExistingFiles (Visual Studio's publish does it): empty the folder first
                if (profile.target === 'Folder' && profile.settings.deleteExistingFiles && profile.settings.publishDir.trim()) {
                    const folder = publishDirOf(this.projectPath, profile.settings.publishDir);
                    if (!await clearPublishFolder(folder, this.projectPath)) {
                        void vscode.window.showWarningMessage(t('{0} holds the project, or is the root or home folder: its files are not deleted before publishing.', folder));
                    }
                }
                const exitCode = await runTask(createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'publish', target: this.projectPath, profile: profile.name, ...(publishDir ? { publishDir } : {}), ...(profile.target === 'Container' ? { container: true } : {}), ...(configuration ? { configuration } : {}) }));
                const succeeded = exitCode === 0;
                if (succeeded) {
                    await PublishPanel.state?.update(LAST_PUBLISHED_KEY, { ...this.lastPublished(), [profile.path]: new Date().toISOString() });
                }
                await this.init(profile.name);
                await this.post({ type: 'published', profile: profile.name, succeeded });
                break;
            }

            case 'createProfile': {
                const name = newProfileName(listProfiles(this.projectPath).map(p => p.name));
                const frameworks = await DebugConfigService.extractTargetFrameworks(this.projectPath);
                const folder = profilesFolder(this.projectPath);
                await fs.promises.mkdir(folder, { recursive: true });
                await fs.promises.writeFile(path.join(folder, `${name}.pubxml`),
                    folderProfileXml({ ...defaultFolderSettings(frameworks[0]), publishDir: request.publishDir }), 'utf8');
                await this.init(name);
                break;
            }

            case 'createContainerProfile': {
                const name = containerProfileName(request.settings, listProfiles(this.projectPath).map(p => p.name));
                const folder = profilesFolder(this.projectPath);
                await fs.promises.mkdir(folder, { recursive: true });
                await fs.promises.writeFile(path.join(folder, `${name}.pubxml`),
                    containerProfileXml(request.settings, this.defaultRepository(), isConsoleProject(this.projectXml())), 'utf8');
                await this.init(name);
                break;
            }

            case 'saveContainerSettings': {
                const profile = this.profile(request.profile);
                const xml = await fs.promises.readFile(profile.path, 'utf8');
                await fs.promises.writeFile(profile.path, applyContainerSettings(xml, request.settings, this.defaultRepository()), 'utf8');
                await this.init(profile.name);
                break;
            }

            case 'copyImageName': {
                const container = this.profile(request.profile).container;
                if (container) {
                    await vscode.env.clipboard.writeText(containerImageName(container, this.defaultRepository()));
                }
                break;
            }

            case 'saveSettings': {
                const profile = this.profile(request.profile);
                const xml = await fs.promises.readFile(profile.path, 'utf8');
                await fs.promises.writeFile(profile.path, applySettings(xml, request.settings), 'utf8');
                await this.init(profile.name);
                break;
            }

            case 'renameProfile': {
                const profile = this.profile(request.profile);
                const taken = listProfiles(this.projectPath).map(p => p.name.toLowerCase());
                const name = await vscode.window.showInputBox({
                    title: t('Rename publish profile'),
                    value: profile.name,
                    validateInput: value => profileNameProblem(value, profile.name, taken),
                });
                if (!name || name.trim() === profile.name) {
                    break;
                }
                const target = path.join(path.dirname(profile.path), `${name.trim()}.pubxml`);
                await fs.promises.rename(profile.path, target);
                // Visual Studio's per-user settings of the profile go along
                if (fs.existsSync(`${profile.path}.user`)) {
                    await fs.promises.rename(`${profile.path}.user`, `${target}.user`);
                }
                await this.init(name.trim());
                break;
            }

            case 'deleteProfile': {
                const profile = this.profile(request.profile);
                const choice = await vscode.window.showWarningMessage(t('Delete the publish profile \'{0}\'?', profile.name), { modal: true }, t('Delete'));
                if (choice !== t('Delete')) {
                    break;
                }
                await fs.promises.rm(profile.path, { force: true });
                await fs.promises.rm(`${profile.path}.user`, { force: true });
                await this.init();
                break;
            }

            case 'openProfile':
                await vscode.window.showTextDocument(vscode.Uri.file(this.profile(request.profile).path));
                break;

            case 'openFolder': {
                const profile = this.profile(request.profile);
                const archiveFile = this.archiveFile(profile);
                const folder = archiveFile ? path.dirname(archiveFile) : publishDirOf(this.projectPath, profile.settings.publishDir);
                if (!fs.existsSync(folder)) {
                    vscode.window.showInformationMessage(t('{0} doesn\'t exist yet. Publish first.', folder));
                    break;
                }
                await vscode.env.openExternal(vscode.Uri.file(folder));
                break;
            }

            case 'browseFolder': {
                const [picked] = await vscode.window.showOpenDialog({
                    canSelectFiles: false,
                    canSelectFolders: true,
                    canSelectMany: false,
                    defaultUri: vscode.Uri.file(publishDirOf(this.projectPath, request.current || '.')),
                    openLabel: t('Select Folder'),
                }) ?? [];
                if (picked) {
                    // Inside the project the location stays relative, like Visual Studio's default
                    const relative = path.relative(path.dirname(this.projectPath), picked.fsPath);
                    const location = relative === '' ? './'
                        : !relative.startsWith('..') && !path.isAbsolute(relative) ? `${relative.split(path.sep).join('/')}/`
                            : picked.fsPath;
                    await this.post({ type: 'folderPicked', path: location });
                }
                break;
            }
        }
    }
}
