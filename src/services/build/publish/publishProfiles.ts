import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { t } from '../../../core/i18n';
import { projectSdks } from '../../../parsers/projectKind';

/** The settings of a Folder publish profile, as Visual Studio's publish settings dialog shows them */
export interface FolderSettings {
    readonly configuration: string;
    readonly targetFramework?: string;
    /** As written in the profile, relative to the project or absolute */
    readonly publishDir: string;
    /** Deployment mode: self-contained, else framework-dependent */
    readonly selfContained: boolean;
    /** Target runtime; none is "Portable" */
    readonly runtimeIdentifier?: string;
    readonly singleFile: boolean;
    readonly readyToRun: boolean;
    readonly trimmed: boolean;
    readonly deleteExistingFiles: boolean;
}

/**
 * The settings of a container registry profile Visual Studio makes with the .NET SDK container build
 * (`WebPublishMethod=Container`, `ContainerPublishMethod=NetSdk`); `dotnet publish -p:PublishProfile=<name>` builds the image
 */
export interface ContainerSettings {
    /** host[:port] (`RegistryUrl`, else `ContainerRegistry`); empty: the local Docker or Podman */
    readonly registry: string;
    /** `ContainerRepository`; undefined: the SDK's default, the assembly name in lowercase */
    readonly repository?: string;
    /** One tag, or several separated by `;` */
    readonly tag: string;
    /** `ContainerBaseImage`; undefined: the SDK infers it from the project */
    readonly baseImage?: string;
    readonly runtimeIdentifier: string;
    readonly configuration: string;
    /** `ContainerArchiveOutputPath`: a .tar.gz file (or a folder for one) instead of a registry */
    readonly archiveOutputPath?: string;
}

/**
 * What a profile publishes to: `Folder`; `Container` (a registry with the .NET SDK's container build, published here);
 * `Dockerfile` (a registry with Visual Studio's Docker build, which `dotnet publish` can't run); or Visual Studio's
 * publish method or provider of other targets (ZipDeploy, MSDeploy, FTP, ...)
 */
export type PublishTarget = 'Folder' | 'Container' | 'Dockerfile' | string;

export interface PublishProfile {
    readonly name: string;
    /** The .pubxml file */
    readonly path: string;
    readonly target: PublishTarget;
    readonly settings: FolderSettings;
    /** For `Container` profiles */
    readonly container?: ContainerSettings;
}

const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The text with comments blanked out (same length, line breaks kept): a commented-out property is not read or edited */
const withoutComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, comment => comment.replace(/[^\r\n]/g, ' '));

function property(xml: string, name: string): string | undefined {
    const value = new RegExp(`<${name}>([^<]*)</${name}>`).exec(withoutComments(xml))?.[1];
    return value === undefined ? undefined : unescape(value.trim());
}

/** The profile has the property, also empty (`<Name />`) */
const hasProperty = (xml: string, name: string) => new RegExp(`<${name}\\s*(/>|>)`).test(withoutComments(xml));

const isTrue = (value: string | undefined) => value?.toLowerCase() === 'true';

/**
 * The folder `dotnet publish` must be told: a profile of an older Visual Studio names it only as PublishUrl, which the
 * command line ignores (the files would go to the default bin/<Configuration>/<framework>/publish). Absolute; undefined
 * when the profile has a PublishDir (or names no folder).
 */
export function publishDirOverride(xml: string, projectDir: string): string | undefined {
    const url = property(xml, 'PublishUrl');
    if (property(xml, 'PublishDir') !== undefined || !url) {
        return undefined;
    }
    return path.resolve(projectDir, url.replace(/[\\/]+/g, path.sep));
}

/** What the profile publishes to; see PublishTarget */
function targetOf(xml: string): PublishTarget {
    const method = property(xml, 'WebPublishMethod');
    if (!method || method === 'FileSystem') {
        return 'Folder';
    }
    // Visual Studio's Docker build (a Dockerfile): older versions write Custom + DockerPublish
    if (method === 'Custom' && isTrue(property(xml, 'DockerPublish'))) {
        return 'Dockerfile';
    }
    if (method !== 'Container') {
        return method;
    }
    // Azure App Service or Container Apps deploy the image after the push: Visual Studio's
    const provider = property(xml, 'PublishProvider');
    if (provider && provider !== 'ContainerRegistry') {
        return provider;
    }
    // NetSdk, or none (the SDK's own DefaultContainer profile); any other value builds from a Dockerfile
    const containerMethod = property(xml, 'ContainerPublishMethod');
    return !containerMethod || containerMethod === 'NetSdk' ? 'Container' : 'Dockerfile';
}

/** The configuration: Visual Studio's newer profiles name it LastUsedBuildConfiguration */
const configurationOf = (xml: string) => property(xml, 'Configuration') || property(xml, 'LastUsedBuildConfiguration') || 'Release';

/**
 * The configuration `dotnet publish` must be told, as Visual Studio passes it to its build: the profile's Configuration, else its
 * LastUsedBuildConfiguration; undefined when it names neither. The profile's Configuration alone is not enough: since .NET 8
 * `dotnet publish` sets Release (PublishRelease) before it reads the profile, so a Debug profile published in Release (#123)
 */
export function publishConfiguration(xml: string): string | undefined {
    return property(xml, 'Configuration') || property(xml, 'LastUsedBuildConfiguration') || undefined;
}

/** The registry the SDK pushes to: RegistryUrl wins over ContainerRegistry (the SDK maps Visual Studio's RegistryUrl onto it) */
const registryOf = (xml: string) => property(xml, 'RegistryUrl') || property(xml, 'ContainerRegistry') || '';

/** ContainerImageTags wins, then Visual Studio's PublishImageTag (the SDK copies it into ContainerImageTag), then ContainerImageTag */
const tagOf = (xml: string) => property(xml, 'ContainerImageTags') || property(xml, 'PublishImageTag') || property(xml, 'ContainerImageTag') || 'latest';

function containerSettings(xml: string): ContainerSettings {
    return {
        registry: registryOf(xml),
        repository: property(xml, 'ContainerRepository') || undefined,
        tag: tagOf(xml),
        baseImage: property(xml, 'ContainerBaseImage') || undefined,
        runtimeIdentifier: property(xml, 'RuntimeIdentifier') || property(xml, 'ContainerRuntimeIdentifier') || 'linux-x64',
        configuration: configurationOf(xml),
        archiveOutputPath: property(xml, 'ContainerArchiveOutputPath') || undefined,
    };
}

export function parseProfile(xml: string, profilePath: string): PublishProfile {
    const target = targetOf(xml);
    return {
        name: path.basename(profilePath, '.pubxml'),
        path: profilePath,
        target,
        ...(target === 'Container' ? { container: containerSettings(xml) } : {}),
        settings: {
            configuration: configurationOf(xml),
            targetFramework: property(xml, 'TargetFramework') || undefined,
            // Older Visual Studio versions wrote the folder as PublishUrl
            publishDir: property(xml, 'PublishDir') ?? property(xml, 'PublishUrl') ?? '',
            selfContained: isTrue(property(xml, 'SelfContained')),
            runtimeIdentifier: property(xml, 'RuntimeIdentifier') || undefined,
            singleFile: isTrue(property(xml, 'PublishSingleFile')),
            readyToRun: isTrue(property(xml, 'PublishReadyToRun')),
            trimmed: isTrue(property(xml, 'PublishTrimmed')),
            deleteExistingFiles: isTrue(property(xml, 'DeleteExistingFiles')),
        },
    };
}

/** Sets a property in the profile (removes it for `undefined`), keeping everything else as it is */
function setProperty(xml: string, name: string, value: string | undefined): string {
    const text = withoutComments(xml);
    const existing = new RegExp(`([ \\t]*)(?:<${name}>[^<]*</${name}>|<${name}\\s*/>)[ \\t]*(\\r?\\n)?`).exec(text);
    if (existing) {
        const replacement = value === undefined ? '' : `${existing[1]}<${name}>${escape(value)}</${name}>${existing[2] ?? ''}`;
        return xml.slice(0, existing.index) + replacement + xml.slice(existing.index + existing[0].length);
    }
    if (value === undefined) {
        return xml;
    }
    const groupEnd = /([ \t]*)<\/PropertyGroup>/.exec(text);
    if (!groupEnd) {
        throw new Error('The publish profile has no PropertyGroup');
    }
    const nl = xml.includes('\r\n') ? '\r\n' : '\n';
    const sibling = /\n([ \t]*)<\w/.exec(text.slice(text.indexOf('<PropertyGroup')))?.[1] ?? `${groupEnd[1]}  `;
    return xml.slice(0, groupEnd.index) + `${sibling}<${name}>${escape(value)}</${name}>${nl}` + xml.slice(groupEnd.index);
}

/** Writes the settings into a profile; options that are off are left out, as Visual Studio does */
export function applySettings(xml: string, settings: FolderSettings): string {
    const flag = (on: boolean) => on ? 'true' : undefined;
    const properties: [string, string | undefined][] = [
        ['Configuration', settings.configuration],
        ['PublishDir', settings.publishDir],
        ['TargetFramework', settings.targetFramework],
        ['SelfContained', settings.selfContained ? 'true' : 'false'],
        ['RuntimeIdentifier', settings.runtimeIdentifier],
        ['PublishSingleFile', flag(settings.singleFile)],
        ['PublishReadyToRun', flag(settings.readyToRun)],
        ['PublishTrimmed', flag(settings.trimmed)],
        ['DeleteExistingFiles', flag(settings.deleteExistingFiles)],
    ];
    return properties.reduce((result, [name, value]) => setProperty(result, name, value), xml);
}

/** A new Folder profile in the format Visual Studio 2022 writes */
export function folderProfileXml(settings: FolderSettings): string {
    const template = `<?xml version="1.0" encoding="utf-8"?>
<!--
https://go.microsoft.com/fwlink/?LinkID=208121.
-->
<Project>
  <PropertyGroup>
    <Configuration></Configuration>
    <Platform>Any CPU</Platform>
    <PublishDir></PublishDir>
    <PublishProtocol>FileSystem</PublishProtocol>
    <_TargetId>Folder</_TargetId>
    <TargetFramework></TargetFramework>
    <SelfContained></SelfContained>
  </PropertyGroup>
</Project>
`;
    return applySettings(template, settings);
}

/** Visual Studio's defaults for a new Folder profile */
export function defaultFolderSettings(targetFramework: string | undefined): FolderSettings {
    return {
        configuration: 'Release',
        targetFramework,
        publishDir: targetFramework ? `bin/Release/${targetFramework}/publish/` : 'bin/Release/publish/',
        selfContained: false,
        singleFile: false,
        readyToRun: false,
        trimmed: false,
        deleteExistingFiles: false,
    };
}

/** The runtimes of Linux containers, which the SDK builds images for */
export const CONTAINER_RUNTIMES = ['linux-x64', 'linux-arm64', 'linux-musl-x64', 'linux-musl-arm64'];

/**
 * Writes container settings into a profile, keeping everything else (Azure's ResourceId, comments, Imports, ...). The registry
 * goes into the property the profile has (both when it has both: RegistryUrl wins in the SDK, and an emptied RegistryUrl
 * would let ContainerRegistry win); the image name only when it is not the default; several tags into ContainerImageTags.
 */
export function applyContainerSettings(xml: string, settings: ContainerSettings, defaultRepository: string): string {
    const optional = (value: string | undefined) => value?.trim() || undefined;
    let result = xml;
    // A .tar.gz profile has no registry: the SDK writes the file and pushes nowhere
    const registry = optional(settings.archiveOutputPath) ? undefined : optional(settings.registry);
    const hasUrl = hasProperty(result, 'RegistryUrl');
    const hasContainerRegistry = hasProperty(result, 'ContainerRegistry');
    if (hasUrl || !hasContainerRegistry) {
        result = setProperty(result, 'RegistryUrl', registry);
    }
    if (hasContainerRegistry) {
        result = setProperty(result, 'ContainerRegistry', registry);
    }
    const repository = optional(settings.repository);
    result = setProperty(result, 'ContainerRepository', repository === defaultRepository ? undefined : repository);
    const tags = settings.tag.split(';').map(tag => tag.trim()).filter(Boolean);
    if (tags.length > 1) {
        result = setProperty(result, 'PublishImageTag', undefined);
        result = setProperty(result, 'ContainerImageTag', undefined);
        result = setProperty(result, 'ContainerImageTags', tags.join(';'));
    } else {
        const tag = tags[0] ?? 'latest';
        result = setProperty(result, 'ContainerImageTags', undefined);
        // PublishImageTag as Visual Studio writes it, unless the profile has only the SDK's ContainerImageTag
        result = hasProperty(result, 'ContainerImageTag') && !hasProperty(result, 'PublishImageTag')
            ? setProperty(result, 'ContainerImageTag', tag)
            : setProperty(result, 'PublishImageTag', tag);
    }
    result = setProperty(result, 'ContainerBaseImage', optional(settings.baseImage));
    result = setProperty(result, 'RuntimeIdentifier', settings.runtimeIdentifier);
    result = setProperty(result, hasProperty(result, 'Configuration') ? 'Configuration' : 'LastUsedBuildConfiguration', settings.configuration);
    return setProperty(result, 'ContainerArchiveOutputPath', optional(settings.archiveOutputPath));
}

/**
 * A new container registry profile in the shape Visual Studio writes ("Docker Container Registry > Other", .NET SDK build);
 * `console`: a project that is not a web project gets Visual Studio's console target
 */
export function containerProfileXml(settings: ContainerSettings, defaultRepository: string, console = false): string {
    const template = `<?xml version="1.0" encoding="utf-8"?>
<!-- https://go.microsoft.com/fwlink/?LinkID=208121. -->
<Project>
  <PropertyGroup>
    <WebPublishMethod>Container</WebPublishMethod>
    <ContainerPublishMethod>NetSdk</ContainerPublishMethod>
    <RegistryUrl></RegistryUrl>
    <PublishImageTag></PublishImageTag>
    <PublishProvider>ContainerRegistry</PublishProvider>
    <LastUsedBuildConfiguration></LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <RuntimeIdentifier></RuntimeIdentifier>
    <_TargetId>${console ? 'NetSdkConsoleCustomContainerRegistry' : 'NetSdkCustomContainerRegistry'}</_TargetId>
  </PropertyGroup>
</Project>
`;
    return applyContainerSettings(template, settings, defaultRepository);
}

/** Defaults for a new container profile: the local Docker or Podman, tag latest, this machine's architecture */
export function defaultContainerSettings(arch: string = process.arch): ContainerSettings {
    return { registry: '', tag: 'latest', runtimeIdentifier: arch === 'arm64' ? 'linux-arm64' : 'linux-x64', configuration: 'Release' };
}

/**
 * The image name the SDK gives a project without ContainerRepository: its assembly name (else the project file's name), in
 * lowercase, with what an image name can't hold replaced by `-` (`Shop.Web` gives `shop-web`)
 */
export function defaultContainerRepository(projectPath: string, projectXml: string): string {
    const assemblyName = property(projectXml, 'AssemblyName') || path.basename(projectPath, path.extname(projectPath));
    return assemblyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The image as the registry knows it: `registry/repository:tag` (the first tag); in a .tar.gz file `repository:tag` */
export function containerImageName(settings: ContainerSettings, defaultRepository: string): string {
    const registry = settings.archiveOutputPath?.trim() ? '' : settings.registry.trim();
    const tag = settings.tag.split(';').map(part => part.trim()).find(Boolean) ?? 'latest';
    return `${registry ? `${registry}/` : ''}${settings.repository?.trim() || defaultRepository}:${tag}`;
}

/** The .tar.gz file the SDK writes for ContainerArchiveOutputPath: the path itself, or `<repository>.tar.gz` in that folder */
export function containerArchiveFile(projectPath: string, archiveOutputPath: string, repository: string): string {
    const target = publishDirOf(projectPath, archiveOutputPath);
    return /\.tar\.gz$/i.test(archiveOutputPath.trim()) ? target : path.join(target, ...`${repository}.tar.gz`.split('/'));
}

const sdksOf = (projectXml: string) => projectSdks(withoutComments(projectXml));

/**
 * A project the SDK builds no image for without `<EnableSdkContainerSupport>true</EnableSdkContainerSupport>`: the Web and
 * Worker SDKs turn it on, a plain `Microsoft.NET.Sdk` project (a console app) needs it in the project or a Directory.Build.props
 */
export function needsContainerSupport(projectXml: string, buildPropsXml: readonly string[] = []): boolean {
    const sdks = sdksOf(projectXml);
    if (!sdks.length || sdks.some(sdk => /Microsoft\.NET\.Sdk\.(Web|Worker|Razor)/i.test(sdk))) {
        return false;
    }
    return ![projectXml, ...buildPropsXml].some(xml => isTrue(property(xml, 'EnableSdkContainerSupport')));
}

/** Visual Studio gives a project that is not a web project its console target */
export const isConsoleProject = (projectXml: string) => !sdksOf(projectXml).some(sdk => /Microsoft\.NET\.Sdk\.(Web|Razor)/i.test(sdk));

/** The publish folder on disk; profiles may use Visual Studio's backslashes */
export function publishDirOf(projectPath: string, publishDir: string): string {
    return path.resolve(path.dirname(projectPath), publishDir.replace(/\\/g, '/'));
}

/**
 * "Delete all existing files prior to publish": empties the publish folder (it stays). `dotnet publish` leaves the
 * option to Visual Studio's own publish, so it is done here. Refused (returns false, nothing deleted) for a folder that
 * holds the project itself, the file system root or the home folder.
 */
export async function clearPublishFolder(folder: string, projectPath: string, home: string = os.homedir()): Promise<boolean> {
    const resolved = path.resolve(folder);
    const holdsProject = !path.relative(resolved, path.dirname(path.resolve(projectPath))).startsWith('..');
    if (holdsProject || resolved === path.parse(resolved).root || resolved === path.resolve(home)) {
        return false;
    }
    const entries = await fs.promises.readdir(resolved).catch(() => [] as string[]);
    await Promise.all(entries.map(entry => fs.promises.rm(path.join(resolved, entry), { recursive: true, force: true })));
    return true;
}

/** FolderProfile, then FolderProfile1, FolderProfile2, ... like Visual Studio */
export function newProfileName(existing: readonly string[], base = 'FolderProfile'): string {
    const taken = new Set(existing.map(name => name.toLowerCase()));
    let name = base;
    for (let i = 1; taken.has(name.toLowerCase()); i++) {
        name = `${base}${i}`;
    }
    return name;
}

/** Visual Studio names a container profile after the registry (`localhost:5000` gives `localhost_5000`); ContainerProfile without one */
export function containerProfileName(settings: ContainerSettings, existing: readonly string[]): string {
    const registry = settings.archiveOutputPath?.trim() ? '' : settings.registry.trim();
    return newProfileName(existing, registry ? registry.replace(/[\\/:*?"<>|;,]/g, '_') : 'ContainerProfile');
}

export function profilesFolder(projectPath: string): string {
    return path.join(path.dirname(projectPath), 'Properties', 'PublishProfiles');
}

/** The publish profiles of a project (`Properties/PublishProfiles/*.pubxml`), sorted by name */
export function listProfiles(projectPath: string): PublishProfile[] {
    const folder = profilesFolder(projectPath);
    let files: string[];
    try {
        files = fs.readdirSync(folder).filter(file => file.toLowerCase().endsWith('.pubxml'));
    } catch {
        return [];
    }
    return files
        .map(file => parseProfile(fs.readFileSync(path.join(folder, file), 'utf8'), path.join(folder, file)))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Why `value` cannot be the new name of a publish profile, or undefined. `;` and `,` split `-property:PublishProfile=<name>`
 * (MSB1006), the others cannot be in a file name.
 */
export function profileNameProblem(value: string, currentName: string, takenNames: readonly string[]): string | undefined {
    const name = value.trim();
    if (!name) {
        return t('Enter a name');
    }
    if (/[\\/:*?"<>|;,]/.test(name)) {
        return t('The name can\'t contain \\ / : * ? " < > | ; ,');
    }
    if (name.toLowerCase() !== currentName.toLowerCase() && takenNames.map(taken => taken.toLowerCase()).includes(name.toLowerCase())) {
        return t('A profile with that name exists');
    }
    return undefined;
}
