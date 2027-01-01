import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { logger } from '../../core/logger';
import { PublishInit, PublishMessage, PublishRequest, publishRequests } from '../../types/publish';
import { followActiveSolution, OpenPanels, PanelHost } from './panelHost';
import { OwnWrites } from '../../services/shared/ownWrites';
import type { FeatureContext } from '../../features/featureContext';
import {
    applySettings, defaultFolderSettings, folderProfileXml, listProfiles, newProfileName, profileNameProblem, profilesFolder, PublishProfile, publishDirOf, publishDirOverride, clearPublishFolder, deletesOutsideSolution,
    applyContainerSettings, containerArchiveFile, containerImageName, containerProfileName, containerProfileXml, CONTAINER_RUNTIMES, defaultContainerRepository,
    defaultContainerSettings, isConsoleProject, needsContainerSupport, publishConfiguration,
} from '../../services/build/publish/publishProfiles';
import { setProperty as setProjectProperty, isRefusal } from '../../parsers/projectPropertyWriter';
import { BuildConfiguration } from '../../services/build/buildConfiguration';
import { extractTargetFrameworks } from '../../services/debug/launch/targetFramework';
import { createDotnetTask, DOTNET_TASK_TYPE } from '../../services/build/dotnetTaskProvider';
import { runCheckedTask } from '../../services/build/checkedTask';
import { t } from '../../core/i18n';
import { assertNever } from '../../core/assertNever';
import { applyAzureBuildSettings, azureProfileName, azureProfileXml } from '../../services/build/publish/azureProfiles';
import { AzureClient, AzureError, getSite, listSubscriptions, listWebApps } from '../../services/build/publish/azureArm';
import { azureToken } from '../../services/build/publish/azureAuth';
import { armUrl, kuduUrl } from '../../services/build/publish/azureEndpoints';
import { authDeps, azureHttp } from '../../services/build/publish/azureServices';
import { deployZip } from '../../services/build/publish/kuduDeploy';
import { zipFolder } from '../../services/build/publish/zipFolder';
import { SolutionService } from '../../services/solution/solutionService';
import { writeFileRetrying } from '../../services/shared/writeFileRetrying';

const log = logger('PublishPanel');

const sameFile = (a: string, b: string) => {
    const key = (file: string) => process.platform === 'win32' ? path.normalize(file).toLowerCase() : path.normalize(file);
    return key(a) === key(b);
};

/** Target runtimes Visual Studio offers for Folder profiles, besides "Portable" */
const RUNTIMES = ['win-x64', 'win-x86', 'win-arm64', 'osx-x64', 'osx-arm64', 'linux-x64', 'linux-arm64', 'linux-musl-x64', 'linux-musl-arm64'];
const LAST_PUBLISHED_KEY = 'shinobi.publish.lastPublished';

/** What an Azure error means for the user: Azure's own message, and what to do for a refused sign-in or a missing role */
function azureProblem(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof AzureError && error.status === 401) {
        return t('Azure refused the sign-in: {0} Sign in again (az login, or sign out of the Microsoft account under Accounts in VS Code and publish again).', message);
    }
    if (error instanceof AzureError && error.status === 403) {
        return t('Azure refused it: {0} Deploying needs the Website Contributor or Contributor role on the app.', message);
    }
    return message;
}

/** This machine's runtime identifier, e.g. linux-x64 */
function hostRuntime(): string {
    const os = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'osx' : 'linux';
    return `${os}-${process.arch === 'ia32' ? 'x86' : process.arch}`;
}

/** Visual Studio's Publish page for a project, in an editor tab */
export class PublishPanel {
    private static readonly open = new OpenPanels<PublishPanel>();
    /** How long to wait between two asks for the state of a deployment (tests: 0) */
    static pollDelay = 2000;
    /** How long changes on disk are gathered before the profiles are read again (a git checkout writes many at once) */
    static followDelay = 100;

    /** Opens (or shows) the Publish tab of a project */
    static show(ctx: FeatureContext, projectPath: string): void {
        if (this.open.reveal(projectPath)) {
            return;
        }
        this.open.add(projectPath, new PublishPanel(projectPath, ctx.extensionUri, ctx.workspaceState));
    }

    readonly host: PanelHost<PublishMessage>;
    private readonly projectName: string;

    /** `state`: the workspace's, when each profile was last published */
    private constructor(private readonly projectPath: string, extensionUri: vscode.Uri, private readonly state: vscode.Memento) {
        this.projectName = path.basename(projectPath, path.extname(projectPath));
        this.host = new PanelHost({ viewType: 'shinobi.publish', title: t('Publish: {0}', this.projectName), extensionUri, bundle: 'publish-view', log });
        this.host.onRequest(publishRequests, (request: PublishRequest) => this.handle(request));
        this.followProfiles();
        // The tab belongs to the solution: it closes with it, when the project leaves it, or when its project file stayed gone
        // (the project fires a change once the file stayed deleted; a file replaced on disk comes back at once)
        followActiveSolution(this.host, SolutionService, solution => [solution.onDidChange(() => this.closeUnlessInSolution())], () => {
            // Open Solution disposes the old solution before it loads the new one: the tab waits for the new one
            if (!SolutionService.getActiveSolution() && SolutionService.switching) {
                return;
            }
            this.closeUnlessInSolution();
        });
    }

    private closeUnlessInSolution(): void {
        const solution = SolutionService.getActiveSolution();
        const inSolution = !!solution && [...solution.projects.keys()].some(project => sameFile(project, this.projectPath));
        if (!inSolution || !fs.existsSync(this.projectPath)) {
            this.host.dispose();
        }
    }

    /**
     * Follows the profiles on disk (.pubxml and Visual Studio's .pubxml.user): one created, changed or deleted outside the tab is
     * shown in it. The tab's own writes answer with `init` themselves and are skipped here.
     */
    private followProfiles(): void {
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(this.projectPath), 'Properties/PublishProfiles/*.{pubxml,pubxml.user}'));
        let timer: ReturnType<typeof setTimeout> | undefined;
        const changed = (file: vscode.Uri) => {
            if (OwnWrites.isOwn(file.fsPath)) {
                return;
            }
            clearTimeout(timer);
            timer = setTimeout(() => {
                timer = undefined;
                void this.payload().then(payload => this.host.isDisposed ? undefined : this.post({ type: 'changed', payload }))
                    .catch(error => log.error('The publish profiles could not be read:', error));
            }, PublishPanel.followDelay);
        };
        this.host.register(watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed), { dispose: () => clearTimeout(timer) });
    }

    /** Writes a profile and remembers it as the tab's own write (the watcher skips it) */
    private async writeProfile(file: string, text: string): Promise<void> {
        await fs.promises.writeFile(file, text, 'utf8');
        OwnWrites.record(file);
    }

    private post(message: PublishMessage): Thenable<boolean> {
        return this.host.post(message);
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
            await writeFileRetrying(this.projectPath, result.text);
        } catch (error) {
            // A read-only project file (a lock, file permissions): the same message as for a layout it can't take
            log.warn(`Could not write ${this.projectPath}:`, error);
            refused();
            return false;
        }
        return true;
    }

    private lastPublished(): Record<string, string> {
        return this.state.get<Record<string, string>>(LAST_PUBLISHED_KEY) ?? {};
    }

    private async init(selected?: string): Promise<void> {
        await this.post({ type: 'init', payload: await this.payload(selected) });
    }

    private async payload(selected?: string): Promise<PublishInit> {
        const frameworks = await extractTargetFrameworks(this.projectPath);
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
                    ...(profile.azure ? { azure: profile.azure } : {}),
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
        return payload;
    }

    private async handle(request: PublishRequest): Promise<void> {
        switch (request.type) {
            case 'ready':
                await this.init();
                break;

            case 'publish': {
                const profile = this.profile(request.profile);
                if (profile.target === 'Azure') {
                    await this.publishToAzure(profile);
                    break;
                }
                if (profile.target === 'Dockerfile') {
                    throw new Error(t('This profile builds the image from a Dockerfile with Visual Studio\'s container tools, which dotnet publish can\'t do. Publish it from Visual Studio, or build the image with docker build or podman build.'));
                }
                if (profile.target === 'Container' && !await this.ensureContainerSupport()) {
                    break;
                }
                // dotnet publish ignores DeleteExistingFiles (Visual Studio's publish does it): the folder is emptied here, and only
                // inside the solution's folder (a cloned repository's profile must not empty another project or ~/Documents)
                const deleteFolder = profile.target === 'Folder' && profile.settings.deleteExistingFiles && profile.settings.publishDir.trim()
                    ? publishDirOf(this.projectPath, profile.settings.publishDir) : undefined;
                if (deleteFolder && await deletesOutsideSolution(deleteFolder, SolutionService.getActiveSolution()?.solutionPath)) {
                    throw new Error(t('Publish deletes existing files only inside the solution\'s folder; {0} is outside. Untick "Delete all existing files prior to publish" in the profile, or publish into the solution\'s folder.', deleteFolder));
                }
                await this.post({ type: 'publishing', profile: profile.name });
                const xml = await fs.promises.readFile(profile.path, 'utf8');
                const publishDir = profile.target === 'Folder' ? publishDirOverride(xml, path.dirname(this.projectPath)) : undefined;
                const configuration = publishConfiguration(xml);
                if (deleteFolder && !await clearPublishFolder(deleteFolder, this.projectPath)) {
                    void vscode.window.showWarningMessage(t('{0} holds the project, or is the root or home folder: its files are not deleted before publishing.', deleteFolder));
                }
                // exit code and MSBuild's errors: on Windows VS Code reported exit code 0 after error CONTAINER1013, and the tab said Pushed (runCheckedTask)
                const { exitCode, errors, succeeded } = await runCheckedTask(errorLog => createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'publish', target: this.projectPath, profile: profile.name, ...(publishDir ? { publishDir } : {}), ...(profile.target === 'Container' ? { container: true } : {}), ...(configuration ? { configuration } : {}), errorLog }));
                log.info(`Publish of ${path.basename(this.projectPath)} (${profile.name}) ended with exit code ${exitCode}, ${errors.length} error(s) logged`);
                if (succeeded) {
                    await this.state.update(LAST_PUBLISHED_KEY, { ...this.lastPublished(), [profile.path]: new Date().toISOString() });
                }
                await this.init(profile.name);
                await this.post({ type: 'published', profile: profile.name, succeeded });
                break;
            }

            case 'createProfile': {
                const name = newProfileName(listProfiles(this.projectPath).map(p => p.name));
                const frameworks = await extractTargetFrameworks(this.projectPath);
                const folder = profilesFolder(this.projectPath);
                await fs.promises.mkdir(folder, { recursive: true });
                await this.writeProfile(path.join(folder, `${name}.pubxml`),
                    folderProfileXml({ ...defaultFolderSettings(frameworks[0]), publishDir: request.publishDir }));
                await this.init(name);
                break;
            }

            case 'createContainerProfile': {
                const name = containerProfileName(request.settings, listProfiles(this.projectPath).map(p => p.name));
                const folder = profilesFolder(this.projectPath);
                await fs.promises.mkdir(folder, { recursive: true });
                await this.writeProfile(path.join(folder, `${name}.pubxml`),
                    containerProfileXml(request.settings, this.defaultRepository(), isConsoleProject(this.projectXml())));
                await this.init(name);
                break;
            }

            case 'saveContainerSettings': {
                const profile = this.profile(request.profile);
                const xml = await fs.promises.readFile(profile.path, 'utf8');
                await this.writeProfile(profile.path, applyContainerSettings(xml, request.settings, this.defaultRepository()));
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
                await this.writeProfile(profile.path, applySettings(xml, request.settings));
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
                OwnWrites.record(target);
                // Visual Studio's per-user settings of the profile go along
                if (fs.existsSync(`${profile.path}.user`)) {
                    await fs.promises.rename(`${profile.path}.user`, `${target}.user`);
                    OwnWrites.record(`${target}.user`);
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

            case 'azureSignIn': {
                const signedIn = await azureToken(authDeps, { interactive: request.interactive });
                if (!signedIn) {
                    await this.post({ type: 'azureAccount', subscriptions: [] });
                    break;
                }
                try {
                    const subscriptions = await listSubscriptions(this.azureClient(signedIn.token));
                    await this.post({ type: 'azureAccount', account: signedIn.account, source: signedIn.source, subscriptions });
                } catch (error) {
                    await this.post({ type: 'azureAccount', account: signedIn.account, source: signedIn.source, subscriptions: [], error: azureProblem(error) });
                }
                break;
            }

            case 'azureApps': {
                const signedIn = await azureToken(authDeps, { interactive: false, subscriptionId: request.subscriptionId });
                try {
                    if (!signedIn) {
                        throw new Error(t('Not signed in to Azure.'));
                    }
                    await this.post({ type: 'azureApps', subscriptionId: request.subscriptionId, apps: await listWebApps(this.azureClient(signedIn.token), request.subscriptionId) });
                } catch (error) {
                    await this.post({ type: 'azureApps', subscriptionId: request.subscriptionId, apps: [], error: azureProblem(error) });
                }
                break;
            }

            case 'createAzureProfile': {
                const name = azureProfileName(request.app, listProfiles(this.projectPath).map(p => p.name));
                const folder = profilesFolder(this.projectPath);
                await fs.promises.mkdir(folder, { recursive: true });
                await this.writeProfile(path.join(folder, `${name}.pubxml`), azureProfileXml(request.app, request.configuration));
                await this.init(name);
                break;
            }

            case 'saveAzureSettings': {
                const profile = this.profile(request.profile);
                const xml = await fs.promises.readFile(profile.path, 'utf8');
                await this.writeProfile(profile.path, applyAzureBuildSettings(xml, request.settings));
                await this.init(profile.name);
                break;
            }

            case 'openSite': {
                const siteUrl = this.profile(request.profile).azure?.siteUrl;
                if (siteUrl) {
                    await vscode.env.openExternal(vscode.Uri.parse(siteUrl));
                }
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
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
    }

    private azureClient(token: string): AzureClient {
        return { arm: armUrl(), token, http: azureHttp };
    }

    /**
     * Publishes an Azure App Service profile: signs in, finds the app's Kudu, builds with dotnet publish into a temporary
     * folder, zips it and zip-deploys it (also for Web Deploy profiles: msdeploy.exe is Windows only and needs the password
     * Visual Studio keeps encrypted), then opens the site when the profile says so
     */
    private async publishToAzure(profile: PublishProfile): Promise<void> {
        const azure = profile.azure;
        if (!azure) {
            return;
        }
        const step = (text: string) => this.post({ type: 'publishing', profile: profile.name, step: text });
        const fail = async (reason?: string) => {
            await this.init(profile.name);
            await this.post({ type: 'published', profile: profile.name, succeeded: false, ...(reason ? { reason } : {}) });
        };
        await step(t('Signing in to Azure...'));
        const signedIn = await azureToken(authDeps, { interactive: true, subscriptionId: azure.subscriptionId });
        if (!signedIn) {
            await fail(t('Not signed in to Azure. Sign in with the Microsoft account VS Code asks for, or with az login in a terminal, then publish again.'));
            return;
        }
        let scmHost = azure.scmHost;
        let siteUrl = azure.siteUrl;
        if (azure.resourceId) {
            try {
                const site = await getSite(this.azureClient(signedIn.token), azure.resourceId);
                scmHost = site.scmHost ?? scmHost;
                siteUrl = site.defaultHostName ? `https://${site.defaultHostName}` : siteUrl;
            } catch (error) {
                await fail(azureProblem(error));
                return;
            }
        }
        if (!scmHost) {
            await fail(t('The profile names no App Service app (no ResourceId, MSDeployServiceURL or DeployIisAppPath).'));
            return;
        }
        const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'shinobi-publish-'));
        try {
            await step(t('Building...'));
            const xml = await fs.promises.readFile(profile.path, 'utf8');
            const configuration = publishConfiguration(xml);
            const built = await runCheckedTask(errorLog => createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'publish', target: this.projectPath, profile: profile.name, publishDir: folder, azure: true, ...(configuration ? { configuration } : {}), errorLog }));
            if (!built.succeeded) {
                await fail();
                return;
            }
            await step(t('Deploying to {0}...', azure.slot ? `${azure.appName}/${azure.slot}` : azure.appName));
            const zip = await zipFolder(folder);
            await deployZip({
                http: azureHttp, token: signedIn.token, kudu: kuduUrl(scmHost), zip,
                sleep: () => new Promise(resolve => setTimeout(resolve, PublishPanel.pollDelay)),
                onProgress: text => void step(text),
            });
        } catch (error) {
            log.warn(`Publishing ${profile.name} to Azure failed:`, error);
            await fail(azureProblem(error));
            return;
        } finally {
            await fs.promises.rm(folder, { recursive: true, force: true });
        }
        await this.state.update(LAST_PUBLISHED_KEY, { ...this.lastPublished(), [profile.path]: new Date().toISOString() });
        await this.init(profile.name);
        await this.post({ type: 'published', profile: profile.name, succeeded: true, ...(siteUrl ? { siteUrl } : {}) });
        if (siteUrl && azure.launchSite) {
            await vscode.env.openExternal(vscode.Uri.parse(siteUrl));
        }
    }
}
