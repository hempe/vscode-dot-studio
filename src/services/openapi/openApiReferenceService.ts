import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SolutionService } from '../solution/solutionService';
import { ProjectItems } from '../project/items/projectItems';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { isBelow, sameFile } from '../project/items/itemPaths';
import { PackageBrowseService } from '../nuget/packageBrowseService';
import { uninstallPackages } from '../nuget/centralPackageOperations';
import { PackageOperationResult } from '../../types/nuget';
import { VersionUtils } from '../shared/versionUtils';
import { serviceReferencesOutput, showServiceReferenceFailure } from '../serviceReferences/output';
import { Cancellation, download, DownloadCancelled, redactUrl, WebPageAnswer } from '../grpc/download';
import { contentHash, ensureDevelopmentDependency } from '../grpc/protobufReferences';
import { installGrpcPackages, ReferencedPackage } from '../grpc/grpcReferenceService';
import {
    addOpenApiReference as addItem, APIDESCRIPTION_PACKAGE, changeSummary, describeChanges, documentFileName, documentRefusal, generatedCodePath,
    hasOpenApiReferences, isExistingOpenApiReference, listsOpenApiReference, NSWAG_PACKAGE, NEWTONSOFT_PACKAGE, OPENAPI_FOLDER, openApiPackages,
    openApiReferenceFor, readOpenApiMetadata, removeOpenApiReference as removeItem, setOpenApiMetadata, settingsOf, sourceUriInProjectFile,
} from './openApiReferences';
import { isHttpUrl, isValidClassName, OpenApiFormInit, OpenApiSettings, OpenApiSource } from '../../types/openApiReference';
import { isValidNamespace } from '../../types/serviceReferenceOptions';
import { t } from '../../core/i18n';

/** What OpenAPI references need from VS Code, NuGet and MSBuild; replaced in tests */
export interface OpenApiHost {
    /** A modal question with one button besides Cancel: true when it was chosen */
    ask(message: string, detail: string, button: string): Promise<boolean>;
    /** An information message; the button chosen, if any */
    info(message: string, ...buttons: string[]): Promise<string | undefined>;
    /** An error with Show Output */
    fail(message: string): void;
    log(line: string): void;
    progress<T>(title: string, task: (token?: Cancellation) => Promise<T>, cancellable?: boolean): Promise<T>;
    /** Rejects with DownloadCancelled when `token` is cancelled */
    download(url: string, token?: Cancellation): Promise<Buffer>;
    /** The project's evaluation; undefined when MSBuild could not tell */
    items(projectPath: string): Promise<ProjectItems | undefined>;
    referencedPackages(projectPath: string): Promise<readonly ReferencedPackage[]>;
    latestVersion(id: string): Promise<string | undefined>;
    /** Adds the packages, Central Package Management aware */
    installPackages(projectPath: string, packages: readonly { id: string; version: string }[]): Promise<PackageOperationResult[]>;
    /** Removes the package from the project, Central Package Management aware */
    uninstallPackage(projectPath: string, id: string): Promise<PackageOperationResult[]>;
    reevaluate(projectPath: string): Promise<void>;
    /** VS Code's diff of the document before (its content) and after (the file) */
    showDiff(before: string, after: string): Promise<void>;
    openFile(file: string): Promise<void>;
}

/** What the form shows: done (the tab closes), or the reason nothing was done (none: the user cancelled a question) */
export interface FormResult {
    readonly ok: boolean;
    readonly message?: string;
}

const relative = (projectPath: string, file: string) => path.relative(path.dirname(projectPath), file);
const projectName = (projectPath: string) => path.basename(projectPath, path.extname(projectPath));
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const PACKAGES_FAILED = t('Once the package sources can be reached, add the same reference again: that adds the missing packages.');
const notListed = (projectPath: string, documentPath: string) =>
    t('{0} is not listed by itself in {1} (a wildcard or a props file includes it): edit the project file.', path.basename(documentPath), path.basename(projectPath));

/** The problem with the form's values, or undefined */
export function formProblem(source: OpenApiSource, settings: OpenApiSettings, projectDir: string): string | undefined {
    const value = source.value.trim();
    if (!value) {
        return source.kind === 'url' ? t('Enter the address of the OpenAPI document.') : t('Choose the OpenAPI document.');
    }
    if (source.kind === 'url' && !isHttpUrl(value)) {
        return t('Enter an http(s) URL');
    }
    if (source.kind === 'file' && !fs.existsSync(path.resolve(projectDir, value))) {
        return t('{0} does not exist.', value);
    }
    if (settings.namespace.trim() && !isValidNamespace(settings.namespace)) {
        return t('Not a valid namespace');
    }
    if (!isValidClassName(settings.className)) {
        return t('Not a valid class name');
    }
    return undefined;
}

/** Downloads with a cancellable progress notification: the content, or why not ('' when cancelled) */
async function downloadDocument(url: string, title: string, host: OpenApiHost): Promise<Buffer | string> {
    const shown = redactUrl(url);
    let content: Buffer;
    try {
        content = await host.progress(title, token => host.download(url, token), true);
    } catch (error) {
        if (error instanceof DownloadCancelled) {
            host.log(`Downloading ${shown} was cancelled.`);
            return '';
        }
        host.log(`Downloading ${shown} failed: ${errorText(error)}`);
        return error instanceof WebPageAnswer
            ? t('{0} did not send an OpenAPI document ({1})', shown, t('it answered with a web page (HTML), not an OpenAPI document (a sign-in page?)'))
            : t('{0} could not be downloaded', shown);
    }
    const refusal = documentRefusal(content);
    if (refusal) {
        host.log(`Downloading ${shown}: ${refusal}.`);
        return t('{0} did not send an OpenAPI document ({1})', shown, refusal);
    }
    return content;
}

/** Adds the packages the settings need that the project lacks; true when none failed */
async function addPackages(projectPath: string, settings: OpenApiSettings, host: OpenApiHost): Promise<boolean> {
    const referenced = await host.referencedPackages(projectPath);
    const ids = openApiPackages(settings, referenced.map(entry => entry.id));
    if (ids.length === 0) {
        return true;
    }
    const packages: { id: string; version: string }[] = [];
    for (const id of ids) {
        const version = await host.latestVersion(id);
        if (!version) {
            host.log(`${id} was not found on the package sources.`);
            return false;
        }
        packages.push({ id, version });
    }
    host.log(`Adding ${packages.map(entry => `${entry.id} ${entry.version}`).join(', ')} to ${path.basename(projectPath)}`);
    const results = await host.installPackages(projectPath, packages);
    results.forEach(result => host.log(result.message));
    if (results.some(result => !result.success)) {
        return false;
    }
    // Under Central Package Management the reference is written bare: mark NSwag's as dotnet add package does
    if (ids.includes(NSWAG_PACKAGE)) {
        const content = fs.readFileSync(projectPath, 'utf8');
        const marked = ensureDevelopmentDependency(content, NSWAG_PACKAGE);
        if (marked !== content) {
            fs.writeFileSync(projectPath, marked);
        }
    }
    return true;
}

/**
 * Visual Studio's "Add Connected Service > OpenAPI": the document (downloaded into OpenAPIs/ from a URL, or a file),
 * the `<OpenApiReference>` item with the form's settings, and the packages. NSwag generates the client at build.
 */
export async function addOpenApiReference(projectPath: string, source: OpenApiSource, settings: OpenApiSettings, host: OpenApiHost = vscodeOpenApiHost): Promise<FormResult> {
    const projectDir = path.dirname(projectPath);
    const problem = formProblem(source, settings, projectDir);
    if (problem) {
        return { ok: false, message: problem };
    }
    const url = source.kind === 'url' ? source.value.trim() : undefined;
    const existing = (await host.items(projectPath))?.openApi ?? [];
    const projectXml = fs.readFileSync(projectPath, 'utf8');

    let documentPath: string;
    let downloaded: Buffer | undefined;
    if (url) {
        const result = await downloadDocument(url, t('Downloading {0}...', documentFileName(url)), host);
        if (typeof result === 'string') {
            return result ? { ok: false, message: t('{0}. Nothing was changed.', result) } : { ok: false };
        }
        downloaded = result;
        documentPath = path.join(projectDir, OPENAPI_FOLDER, documentFileName(url, result.toString('utf8')));
    } else {
        documentPath = path.resolve(projectDir, source.value.trim());
        const refusal = documentRefusal(fs.readFileSync(documentPath));
        if (refusal) {
            return { ok: false, message: t('{0} cannot be added: {1}.', path.basename(documentPath), refusal) };
        }
    }
    const name = path.basename(documentPath);

    if (isExistingOpenApiReference(existing, projectXml, projectDir, documentPath)) {
        // An Add whose packages failed (offline, say) is finished this way
        const missing = openApiPackages(settings, (await host.referencedPackages(projectPath)).map(entry => entry.id));
        if (missing.length === 0) {
            return { ok: false, message: t('{0} is already an OpenAPI reference of {1}.', name, projectName(projectPath)) };
        }
        return host.progress(t('Adding the packages of OpenAPI reference {0}...', name), async () => {
            const added = await addPackages(projectPath, settings, host);
            await host.reevaluate(projectPath);
            if (added) {
                await host.info(t('{0} was an OpenAPI reference already; its missing packages were added. The client is generated when the project builds.', name));
                return { ok: true } as const;
            }
            return { ok: false, message: t('Adding the packages of OpenAPI reference {0} failed. {1}', name, PACKAGES_FAILED) };
        });
    }

    const reference = openApiReferenceFor(projectDir, documentPath, settings, url);
    const shownAt = reference.link ? path.resolve(projectDir, reference.link.replace(/\\/g, path.sep)) : documentPath;
    const other = existing.find(item => sameFile(item.link ? path.resolve(projectDir, item.link.replace(/[\\/]/g, path.sep)) : item.fullPath, shownAt));
    if (other) {
        return { ok: false, message: t('{0} is already taken by the OpenAPI reference {1}; rename one of the files.', relative(projectPath, shownAt), other.include) };
    }

    if (downloaded && fs.existsSync(documentPath) && contentHash(fs.readFileSync(documentPath)) !== contentHash(downloaded)
        && !await host.ask(t('{0} exists already.', relative(projectPath, documentPath)), t('Replace it with the downloaded file?'), t('Replace'))) {
        return { ok: false };
    }

    return host.progress(t('Adding OpenAPI reference {0}...', name), async () => {
        if (downloaded) {
            fs.mkdirSync(path.dirname(documentPath), { recursive: true });
            fs.writeFileSync(documentPath, downloaded);
        }
        fs.writeFileSync(projectPath, addItem(fs.readFileSync(projectPath, 'utf8'), reference));
        host.log(`Added the OpenAPI reference ${relative(projectPath, documentPath)} to ${path.basename(projectPath)}`);
        const added = await addPackages(projectPath, settings, host);
        await host.reevaluate(projectPath);
        if (added) {
            await host.info(t('OpenAPI reference {0} added. The client is generated when the project builds.', name));
        } else {
            host.fail(t('OpenAPI reference {0} added, but adding its packages failed. {1}', name, PACKAGES_FAILED));
        }
        return { ok: true } as const;
    });
}

/** Configure: what the form starts with, or why the reference cannot be configured */
export function openApiFormInit(projectPath: string, documentPath: string): OpenApiFormInit | { message: string } {
    const metadata = readOpenApiMetadata(fs.readFileSync(projectPath, 'utf8'), path.dirname(projectPath), documentPath);
    if (!metadata) {
        return { message: notListed(projectPath, documentPath) };
    }
    const sourceUri = metadata.SourceUri || metadata.SourceUrl;
    return {
        mode: 'configure',
        projectName: projectName(projectPath),
        documentName: path.basename(documentPath),
        source: sourceUri ? { kind: 'url', value: sourceUri } : { kind: 'file', value: documentPath },
        settings: settingsOf(metadata),
    };
}

/** Configure's Finish: the settings into the item where they are written, then the packages they need */
export async function configureOpenApiReference(projectPath: string, documentPath: string, settings: OpenApiSettings, host: OpenApiHost = vscodeOpenApiHost): Promise<FormResult> {
    const projectDir = path.dirname(projectPath);
    if (settings.namespace.trim() && !isValidNamespace(settings.namespace)) {
        return { ok: false, message: t('Not a valid namespace') };
    }
    if (!isValidClassName(settings.className)) {
        return { ok: false, message: t('Not a valid class name') };
    }
    const content = fs.readFileSync(projectPath, 'utf8');
    if (!listsOpenApiReference(content, projectDir, documentPath)) {
        return { ok: false, message: notListed(projectPath, documentPath) };
    }
    const name = path.basename(documentPath);
    const changed = setOpenApiMetadata(content, projectDir, documentPath, {
        CodeGenerator: settings.codeGenerator, Namespace: settings.namespace, ClassName: settings.className, Options: settings.options,
    });
    return host.progress(t('Configuring OpenAPI reference {0}...', name), async () => {
        if (changed !== content) {
            fs.writeFileSync(projectPath, changed);
            host.log(`Configured the OpenAPI reference ${relative(projectPath, documentPath)} of ${path.basename(projectPath)}`);
            // NSwag's target regenerates only when the document is newer than the client: the client of the old settings goes
            for (const metadata of [readOpenApiMetadata(content, projectDir, documentPath), readOpenApiMetadata(changed, projectDir, documentPath)]) {
                fs.rmSync(generatedCodePath(projectDir, documentPath, metadata ?? {}), { force: true });
            }
        }
        const added = await addPackages(projectPath, settings, host);
        await host.reevaluate(projectPath);
        if (!added) {
            host.fail(t('OpenAPI reference {0} configured, but adding its packages failed. {1}', name, PACKAGES_FAILED));
        } else {
            await host.info(t('OpenAPI reference {0} configured. The client is generated again when the project builds.', name));
        }
        return { ok: true } as const;
    });
}

/**
 * Update (Visual Studio's Refresh): downloads the document again from its `SourceUri` and replaces the local file only
 * when it changed, saying what changed (Show Changes opens the diff). Returns whether the file changed.
 */
export async function updateOpenApiReference(projectPath: string, documentPath: string, host: OpenApiHost = vscodeOpenApiHost): Promise<boolean> {
    const name = path.basename(documentPath);
    // As written: MSBuild's evaluation unescapes %XX (%2B in a signed URL would become +)
    const written = sourceUriInProjectFile(fs.readFileSync(projectPath, 'utf8'), path.dirname(projectPath), documentPath);
    const sourceUri = written ?? (await host.items(projectPath))?.openApi.find(item => sameFile(item.fullPath, documentPath))?.sourceUri;
    if (!sourceUri) {
        await host.info(t('{0} was not added from a URL: there is nothing to update it from.', name));
        return false;
    }
    const result = await downloadDocument(sourceUri, t('Updating {0}...', name), host);
    if (typeof result === 'string') {
        if (result) {
            host.fail(t('Updating {0} failed: {1}. {0} is unchanged.', name, result));
        }
        return false;
    }
    const before = fs.existsSync(documentPath) ? fs.readFileSync(documentPath, 'utf8') : '';
    if (contentHash(before) === contentHash(result)) {
        await host.info(t('{0} is up to date.', name));
        return false;
    }
    fs.mkdirSync(path.dirname(documentPath), { recursive: true });
    fs.writeFileSync(documentPath, result);
    host.log(`Updated ${relative(projectPath, documentPath)} from ${redactUrl(sourceUri)}`);
    const summary = changeSummary(describeChanges(before, result.toString('utf8')));
    const show = t('Show Changes');
    if (await host.info(t('{0} updated from {1}: {2}. The client is generated again when the project builds.', name, redactUrl(sourceUri), summary.replace(/\.$/, '')), show) === show) {
        await host.showDiff(before, documentPath);
    }
    return true;
}

/** The packages written in the project file (not those from props files): Remove takes out only what it can */
function packagesInProjectFile(content: string): string[] {
    return [...content.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<PackageReference\b[^>]*?\bInclude\s*=\s*"([^"]+)"/gi)].map(match => match[1].trim());
}

/**
 * Remove: after one question, the `<OpenApiReference>` item; the document when it was downloaded (has a source URL)
 * into the project; NSwag's packages when no other OpenAPI reference is left. Newtonsoft.Json stays: code may use it.
 */
export async function removeOpenApiReference(projectPath: string, documentPath: string, host: OpenApiHost = vscodeOpenApiHost): Promise<boolean> {
    const projectDir = path.dirname(projectPath);
    const name = path.basename(documentPath);
    const content = fs.readFileSync(projectPath, 'utf8');
    if (!listsOpenApiReference(content, projectDir, documentPath)) {
        await host.info(notListed(projectPath, documentPath));
        return false;
    }
    const removed = removeItem(content, projectDir, documentPath);
    const deleteDocument = !!sourceUriInProjectFile(content, projectDir, documentPath) && isBelow(path.relative(projectDir, documentPath)) && fs.existsSync(documentPath);
    const othersLeft = hasOpenApiReferences(removed)
        || ((await host.items(projectPath))?.openApi ?? []).some(item => !sameFile(item.fullPath, documentPath));
    const listedPackages = packagesInProjectFile(content);
    const packages = othersLeft ? [] : [NSWAG_PACKAGE, APIDESCRIPTION_PACKAGE]
        .map(id => listedPackages.find(listed => listed.toLowerCase() === id.toLowerCase()))
        .filter((id): id is string => !!id);
    const keepsNewtonsoft = listedPackages.some(id => id.toLowerCase() === NEWTONSOFT_PACKAGE.toLowerCase());

    const project = path.basename(projectPath);
    let detail: string;
    if (!deleteDocument && packages.length === 0) {
        detail = t('The <OpenApiReference> item leaves {0}; {1} and the packages stay.', project, name);
    } else {
        const parts = [
            ...(deleteDocument ? [t('the downloaded {0} is deleted', relative(projectPath, documentPath))] : []),
            ...(packages.length ? [t('{0} is removed (no other OpenAPI reference uses it)', packages.join(', '))] : []),
        ];
        detail = t('The <OpenApiReference> item leaves {0}, {1}.', project, parts.join(t(' and ')))
            + (keepsNewtonsoft && packages.length ? ' ' + t('{0} stays.', NEWTONSOFT_PACKAGE) : '');
    }
    if (!await host.ask(t("Remove the OpenAPI reference '{0}'?", name), detail, t('Remove'))) {
        return false;
    }
    // Read again: the project file may have changed while the question was open
    const current = fs.readFileSync(projectPath, 'utf8');
    if (!listsOpenApiReference(current, projectDir, documentPath)) {
        return false;
    }
    fs.writeFileSync(projectPath, removeItem(current, projectDir, documentPath));
    host.log(`Removed the OpenAPI reference ${relative(projectPath, documentPath)} from ${project}`);
    if (deleteDocument) {
        fs.rmSync(documentPath, { force: true });
        const folder = path.dirname(documentPath);
        if (path.basename(folder) === OPENAPI_FOLDER && fs.readdirSync(folder).length === 0) {
            fs.rmdirSync(folder);
        }
    }
    for (const id of packages) {
        const results = await host.uninstallPackage(projectPath, id);
        results.forEach(result => host.log(result.message));
        if (results.some(result => !result.success)) {
            host.fail(t('The OpenAPI reference {0} was removed, but removing {1} failed.', name, id));
        }
    }
    await host.reevaluate(projectPath);
    return true;
}

/** View Generated Code: the file NSwag wrote at the last build */
export async function viewGeneratedCode(projectPath: string, documentPath: string, host: OpenApiHost = vscodeOpenApiHost): Promise<void> {
    const projectDir = path.dirname(projectPath);
    const evaluated = (await host.items(projectPath))?.openApi.find(item => sameFile(item.fullPath, documentPath));
    const written = readOpenApiMetadata(fs.readFileSync(projectPath, 'utf8'), projectDir, documentPath) ?? {};
    const file = generatedCodePath(projectDir, documentPath, {
        CodeGenerator: evaluated?.codeGenerator ?? written.CodeGenerator, OutputPath: evaluated?.outputPath ?? written.OutputPath,
    });
    if (!fs.existsSync(file)) {
        await host.info(t('The client of {0} is generated when {1} builds: build it first.', path.basename(documentPath), projectName(projectPath)));
        return;
    }
    await host.openFile(file);
}

export const vscodeOpenApiHost: OpenApiHost = {
    ask: async (message, detail, button) => await vscode.window.showWarningMessage(message, { modal: true, detail }, button) === button,
    // Waited for only with buttons: the promise ends when the toast closes, and the form would stay busy until then
    info: async (message, ...buttons) => {
        if (buttons.length === 0) {
            void vscode.window.showInformationMessage(message);
            return undefined;
        }
        return vscode.window.showInformationMessage(message, ...buttons);
    },
    fail: message => void showServiceReferenceFailure(message),
    log: line => serviceReferencesOutput().appendLine(line),
    progress: (title, task, cancellable = false) =>
        Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable }, (_progress, token) => task(token))),
    // OpenAPI documents of large services pass 5 MB
    download: (url, token) => download(url, { token, maxBytes: 20 * 1024 * 1024 }),
    items: projectPath => ProjectItemsService.instance.evaluate(projectPath),
    referencedPackages: async projectPath => {
        const packages = await ProjectItemsService.instance.evaluatePackages(projectPath);
        if (packages) {
            return packages.references.map(reference => ({ id: reference.id, version: reference.version }));
        }
        return packagesInProjectFile(fs.readFileSync(projectPath, 'utf8')).map(id => ({ id, version: '' }));
    },
    latestVersion: async id => {
        const details = await PackageBrowseService.getPackageDetails(id);
        return details ? VersionUtils.findLatest([...(details.versions ?? []), details.currentVersion].filter(Boolean)) ?? undefined : undefined;
    },
    installPackages: (projectPath, packages) => installGrpcPackages(projectPath, packages),
    uninstallPackage: async (projectPath, id) => {
        const outcome = await uninstallPackages(id, [projectPath]);
        return outcome.cancelled ? [{ success: false, message: t('Cancelled: the packages were not removed.') }] : outcome.results;
    },
    reevaluate: async projectPath => {
        const project = SolutionService.getActiveSolution()?.getProject(projectPath);
        if (project) {
            await project.reevaluateItems();
        } else {
            ProjectItemsService.instance.invalidate(projectPath);
            await ProjectItemsService.instance.evaluate(projectPath);
        }
    },
    showDiff: async (before, after) => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-openapi-'));
        const old = path.join(folder, path.basename(after));
        fs.writeFileSync(old, before);
        await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(old), vscode.Uri.file(after),
            t('{0} (before the update) ↔ {0}', path.basename(after)));
    },
    openFile: async file => {
        await vscode.window.showTextDocument(vscode.Uri.file(file));
        // Like Visual Studio's generated documents: the next build overwrites it
        await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession');
    },
};
