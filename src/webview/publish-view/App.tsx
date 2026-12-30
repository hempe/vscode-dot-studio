import React, { useEffect, useState } from 'react';
import { AzureSettings, AzureSubscription, AzureWebApp, ContainerSettings, FolderSettings, PublishInit, PublishMessage, PublishProfileView, PublishRequest } from '../../types/publish';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { useHostMessages } from '../shared/useHostMessages';
import { containerProblems } from './containerValidation';

export interface PublishApi {
    postMessage(message: PublishRequest): void;
}

type Status = { readonly kind: 'publishing'; readonly step?: string } | { readonly kind: 'published'; readonly succeeded: boolean; readonly siteUrl?: string; readonly reason?: string };

/** Who is signed in to Azure (from the host's azureAccount) */
interface AzureAccountState {
    readonly account?: string;
    readonly source?: 'vscode' | 'azureCli';
    readonly subscriptions: AzureSubscription[];
    readonly error?: string;
}

interface AzureAppsState {
    readonly subscriptionId: string;
    readonly apps: AzureWebApp[];
    readonly error?: string;
}

/** Keeps the settings consistent like Visual Studio's dialog: what needs a runtime or self-contained goes without them */
export function normalize(settings: FolderSettings, hostRuntime: string): FolderSettings {
    const runtimeIdentifier = settings.selfContained && !settings.runtimeIdentifier ? hostRuntime : settings.runtimeIdentifier;
    const hasRuntime = !!runtimeIdentifier;
    const selfContained = settings.selfContained && hasRuntime;
    return {
        ...settings,
        runtimeIdentifier,
        selfContained,
        singleFile: settings.singleFile && hasRuntime,
        readyToRun: settings.readyToRun && hasRuntime,
        trimmed: settings.trimmed && selfContained,
    };
}

/**
 * Settings being edited, rebased on the profile read from disk again: a field the user has not changed takes the value from disk,
 * one they changed keeps theirs until Save or Cancel (like the fields of the other editors, see shared/useDraft.ts)
 */
export function rebase<T extends object>(base: T, edited: T, next: T): T {
    const result = { ...next } as unknown as Record<string, unknown>;
    const was = base as unknown as Record<string, unknown>;
    const mine = edited as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(was), ...Object.keys(mine)])) {
        if (mine[key] === was[key]) {
            continue;
        }
        if (mine[key] === undefined) {
            delete result[key];
        } else {
            result[key] = mine[key];
        }
    }
    return result as unknown as T;
}

/** A form's settings, started from `initial` and following it when the profile changes on disk (`adjust` keeps them consistent) */
function useProfileSettings<T extends object>(initial: T, adjust: (settings: T) => T = settings => settings) {
    const [settings, setSettings] = useState(initial);
    const [base, setBase] = useState(initial);
    // Adjusted while rendering (React's pattern for state that follows a prop): no frame shows the old values
    if (JSON.stringify(base) !== JSON.stringify(initial)) {
        setBase(initial);
        setSettings(adjust(rebase(base, settings, initial)));
    }
    return [settings, setSettings] as const;
}

const fileOptions = (settings: FolderSettings) => [
    settings.deleteExistingFiles && t('Delete existing files'),
    settings.singleFile && t('Single file'),
    settings.readyToRun && t('ReadyToRun'),
    settings.trimmed && t('Trimmed'),
].filter(Boolean).join(', ') || t('None');

const FolderField: React.FC<{ id: string; label: string; value: string; onChange(value: string): void; onBrowse(): void }> = ({ id, label, value, onChange, onBrowse }) => (
    <div className="field">
        <label htmlFor={id}>{label}</label>
        <div className="toolbar">
            <input id={id} type="text" value={value} onChange={e => onChange(e.target.value)} />
            <button className="action" onClick={onBrowse}>{t('Browse...')}</button>
        </div>
    </div>
);

const SelectField: React.FC<{ id: string; label: string; value: string; options: [string, string][]; onChange(value: string): void }> = ({ id, label, value, options, onChange }) => (
    <div className="field">
        <label htmlFor={id}>{label}</label>
        <Select id={id} value={value} onChange={onChange} options={options.map(([optionValue, optionLabel]) => ({ value: optionValue, label: optionLabel }))} />
    </div>
);

const Check: React.FC<{ id: string; label: string; checked: boolean; disabled?: boolean; onChange(checked: boolean): void }> = ({ id, label, checked, disabled, onChange }) => (
    <div className="check">
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
        <label htmlFor={id}>{label}</label>
    </div>
);

const TextField: React.FC<{ id: string; label: string; value: string; placeholder?: string; disabled?: boolean; problem?: string; onChange(value: string): void }> = (
    { id, label, value, placeholder, disabled, problem, onChange }) => (
    <div className="field">
        <label htmlFor={id}>{label}</label>
        <input id={id} type="text" value={value} placeholder={placeholder} disabled={disabled} aria-invalid={!!problem} onChange={e => onChange(e.target.value)} />
        {problem && <div className="problem" role="alert">{problem}</div>}
    </div>
);

/** The folder Save as .tar.gz starts with */
const DEFAULT_ARCHIVE_PATH = 'bin/container/';

/**
 * Visual Studio's settings of a container registry profile (.NET SDK build): registry, image name, tag, base image, target
 * runtime, configuration; plus saving the image as a .tar.gz file instead, which Visual Studio does not offer
 */
const ContainerForm: React.FC<{
    init: PublishInit;
    initial: ContainerSettings;
    title: string;
    submit: string;
    onSave(settings: ContainerSettings): void;
    onCancel?: () => void;
}> = ({ init, initial, title, submit, onSave, onCancel }) => {
    const [settings, setSettings] = useProfileSettings(initial);
    const update = (changes: Partial<ContainerSettings>) => setSettings(current => ({ ...current, ...changes }));
    const problems = containerProblems(settings);
    const archive = settings.archiveOutputPath !== undefined;
    const configurations = init.configurations.includes(settings.configuration) ? init.configurations : [settings.configuration, ...init.configurations];
    const runtimes = init.containerRuntimes.includes(settings.runtimeIdentifier) ? init.containerRuntimes : [settings.runtimeIdentifier, ...init.containerRuntimes];
    return (
        <section>
            <h2>{title}</h2>
            <p className="note">{t('Builds a container image with the .NET SDK (no Dockerfile, no Docker needed to build it) and pushes it to the registry. Sign in to the registry first with docker login or podman login; no password is stored here.')}</p>
            <TextField id="container-registry" label={t('Registry')} value={settings.registry} disabled={archive}
                placeholder={t('Empty: the local Docker or Podman')} problem={problems.registry} onChange={registry => update({ registry })} />
            <TextField id="container-repository" label={t('Image name')} value={settings.repository ?? ''} placeholder={init.defaultRepository}
                problem={problems.repository} onChange={repository => update({ repository: repository || undefined })} />
            <TextField id="container-tag" label={t('Tag')} value={settings.tag} problem={problems.tag} onChange={tag => update({ tag })} />
            <TextField id="container-base-image" label={t('Base image')} value={settings.baseImage ?? ''} placeholder={t('Default (inferred from the project)')}
                onChange={baseImage => update({ baseImage: baseImage || undefined })} />
            <SelectField id="container-runtime" label={t('Target runtime')} value={settings.runtimeIdentifier}
                options={runtimes.map(r => [r, r])} onChange={runtimeIdentifier => update({ runtimeIdentifier })} />
            <SelectField id="container-configuration" label={t('Configuration')} value={settings.configuration}
                options={configurations.map(c => [c, c])} onChange={configuration => update({ configuration })} />
            <Check id="container-archive" label={t('Save as a .tar.gz file instead (no Docker or registry needed)')} checked={archive}
                onChange={on => update({ archiveOutputPath: on ? DEFAULT_ARCHIVE_PATH : undefined })} />
            {archive && <TextField id="container-archive-path" label={t('File or folder')} value={settings.archiveOutputPath ?? ''}
                problem={problems.archiveOutputPath} onChange={archiveOutputPath => update({ archiveOutputPath })} />}
            <div className="buttons">
                {onCancel && <button className="action" onClick={onCancel}>{t('Cancel')}</button>}
                <button className="action primary" disabled={Object.keys(problems).length > 0} onClick={() => onSave(settings)}>{submit}</button>
            </div>
        </section>
    );
};

/** Visual Studio's profile settings dialog for Folder profiles */
const SettingsForm: React.FC<{
    init: PublishInit;
    initial: FolderSettings;
    pickedFolder?: string;
    onBrowse(current: string): void;
    onSave(settings: FolderSettings): void;
    onCancel(): void;
    /** An Azure App Service profile: no folder and no file options (the app is the target) */
    azure?: boolean;
}> = ({ init, initial, pickedFolder, onBrowse, onSave, onCancel, azure }) => {
    const [settings, setSettings] = useProfileSettings(initial, edited => normalize(edited, init.hostRuntime));
    const update = (changes: Partial<FolderSettings>) => setSettings(current => normalize({ ...current, ...changes }, init.hostRuntime));
    useEffect(() => {
        if (pickedFolder !== undefined) {
            setSettings(current => normalize({ ...current, publishDir: pickedFolder }, init.hostRuntime));
        }
    }, [pickedFolder, init.hostRuntime]);
    const frameworks = settings.targetFramework && !init.frameworks.includes(settings.targetFramework)
        ? [settings.targetFramework, ...init.frameworks] : init.frameworks;
    const configurations = init.configurations.includes(settings.configuration) ? init.configurations : [settings.configuration, ...init.configurations];

    return (
        <section>
            <h2>{t('Profile settings')}</h2>
            <SelectField id="configuration" label={t('Configuration')} value={settings.configuration}
                options={configurations.map(c => [c, c])} onChange={configuration => update({ configuration })} />
            <SelectField id="framework" label={t('Target framework')} value={settings.targetFramework ?? ''}
                options={frameworks.map(f => [f, f])} onChange={targetFramework => update({ targetFramework })} />
            <SelectField id="deployment" label={t('Deployment mode')} value={settings.selfContained ? 'self-contained' : 'framework-dependent'}
                options={[['framework-dependent', t('Framework-dependent')], ['self-contained', t('Self-contained')]]}
                onChange={mode => update({ selfContained: mode === 'self-contained' })} />
            <SelectField id="runtime" label={t('Target runtime')} value={settings.runtimeIdentifier ?? ''}
                options={[['', t('Portable')], ...init.runtimes.map((r): [string, string] => [r, r])]}
                onChange={runtime => update({ runtimeIdentifier: runtime || undefined, ...(runtime ? {} : { selfContained: false }) })} />
            {!azure && <>
                <FolderField id="location" label={t('Target location')} value={settings.publishDir}
                    onChange={publishDir => update({ publishDir })} onBrowse={() => onBrowse(settings.publishDir)} />
                <h2>{t('File publish options')}</h2>
                <Check id="delete-existing" label={t('Delete all existing files prior to publish')} checked={settings.deleteExistingFiles}
                    onChange={deleteExistingFiles => update({ deleteExistingFiles })} />
                <Check id="single-file" label={t('Produce single file')} checked={settings.singleFile} disabled={!settings.runtimeIdentifier}
                    onChange={singleFile => update({ singleFile })} />
                <Check id="ready-to-run" label={t('Enable ReadyToRun compilation')} checked={settings.readyToRun} disabled={!settings.runtimeIdentifier}
                    onChange={readyToRun => update({ readyToRun })} />
                <Check id="trim" label={t('Trim unused code')} checked={settings.trimmed} disabled={!settings.selfContained}
                    onChange={trimmed => update({ trimmed })} />
            </>}
            <div className="buttons">
                <button className="action" onClick={onCancel}>{t('Cancel')}</button>
                <button className="action primary" disabled={!azure && !settings.publishDir.trim()} onClick={() => onSave(settings)}>{t('Save')}</button>
            </div>
        </section>
    );
};

/**
 * Visual Studio's Azure App Service page: the account, subscription, operating system, resource group and app (existing apps;
 * creating one is not here yet), and the configuration
 */
const AzureForm: React.FC<{
    init: PublishInit;
    account?: AzureAccountState;
    apps?: AzureAppsState;
    api: PublishApi;
    onCancel?: () => void;
}> = ({ init, account, apps, api, onCancel }) => {
    const [subscriptionId, setSubscriptionId] = useState<string>();
    const [os, setOs] = useState<'linux' | 'windows'>('linux');
    const [group, setGroup] = useState<string>();
    const [appName, setAppName] = useState<string>();
    const [configuration, setConfiguration] = useState(init.newProfile.configuration);
    useEffect(() => {
        api.postMessage({ type: 'azureSignIn', interactive: false });
    }, [api]);
    const subscriptions = account?.subscriptions ?? [];
    const subscription = subscriptions.find(s => s.id === subscriptionId) ?? subscriptions[0];
    const subscriptionToList = subscription?.id;
    useEffect(() => {
        if (subscriptionToList) {
            api.postMessage({ type: 'azureApps', subscriptionId: subscriptionToList });
        }
    }, [api, subscriptionToList]);
    const listed = subscription && apps?.subscriptionId === subscription.id ? apps : undefined;
    const osApps = (listed?.apps ?? []).filter(app => app.linux === (os === 'linux'));
    const groups = [...new Set(osApps.map(app => app.resourceGroup))].sort((a, b) => a.localeCompare(b));
    const pickedGroup = group && groups.includes(group) ? group : groups[0];
    const groupApps = osApps.filter(app => app.resourceGroup === pickedGroup).sort((a, b) => a.name.localeCompare(b.name));
    const app = groupApps.find(a => a.name === appName) ?? groupApps[0];
    const osLabel = os === 'linux' ? t('Linux') : t('Windows');
    const configurations = init.configurations.includes(configuration) ? init.configurations : [configuration, ...init.configurations];
    return (
        <section>
            <h2>{t('Publish to Azure App Service')}</h2>
            <p className="note">{t('Builds the app with dotnet publish and deploys it to an existing App Service app with zip deploy. Signs in with the Microsoft account in VS Code or the Azure CLI (az login); no password is stored.')}</p>
            <div className="toolbar">
                <span>{!account ? t('Checking the Azure sign-in...')
                    : account.account ? t('Signed in as {0} ({1}).', account.account, account.source === 'azureCli' ? t('Azure CLI') : t('Microsoft account in VS Code'))
                        : t('Not signed in to Azure.')}</span>
                {account && !account.account && <button className="action" onClick={() => api.postMessage({ type: 'azureSignIn', interactive: true })}>{t('Sign in')}</button>}
            </div>
            {account?.error && <div className="problem" role="alert">{account.error}</div>}
            {subscription && <>
                <SelectField id="azure-subscription" label={t('Subscription')} value={subscription.id}
                    options={subscriptions.map(s => [s.id, s.name])} onChange={setSubscriptionId} />
                <SelectField id="azure-os" label={t('Operating system')} value={os}
                    options={[['linux', t('Linux')], ['windows', t('Windows')]]} onChange={value => setOs(value === 'windows' ? 'windows' : 'linux')} />
                {!listed && <div className="status">{t('Loading the apps...')}</div>}
                {listed?.error && <div className="problem" role="alert">{listed.error}</div>}
                {listed && !listed.error && !app && <p className="note">{t('No App Service ({0}) app in this subscription. Create one in the Azure portal or with az webapp create; this tab does not create apps yet.', osLabel)}</p>}
                {app && <>
                    <SelectField id="azure-group" label={t('Resource group')} value={pickedGroup ?? ''} options={groups.map(g => [g, g])} onChange={setGroup} />
                    <SelectField id="azure-app" label={t('App')} value={app.name} options={groupApps.map(a => [a.name, a.name])} onChange={setAppName} />
                </>}
                <SelectField id="azure-configuration" label={t('Configuration')} value={configuration}
                    options={configurations.map(c => [c, c])} onChange={setConfiguration} />
            </>}
            <div className="buttons">
                {onCancel && <button className="action" onClick={onCancel}>{t('Cancel')}</button>}
                <button className="action primary" disabled={!app} onClick={() => app && api.postMessage({ type: 'createAzureProfile', app, configuration })}>{t('Finish')}</button>
            </div>
        </section>
    );
};

/** A new profile: Visual Studio's targets Folder (asks for the location), Container registry and Azure App Service */
const NewProfile: React.FC<{
    init: PublishInit;
    pickedFolder?: string;
    onBrowse(current: string): void;
    onFinish(publishDir: string): void;
    onFinishContainer(settings: ContainerSettings): void;
    onCancel?: () => void;
    azureAccount?: AzureAccountState;
    azureApps?: AzureAppsState;
    api: PublishApi;
}> = ({ init, pickedFolder, onBrowse, onFinish, onFinishContainer, onCancel, azureAccount, azureApps, api }) => {
    const [location, setLocation] = useState(init.newProfile.publishDir);
    const [target, setTarget] = useState<'folder' | 'container' | 'azure'>('folder');
    useEffect(() => {
        if (pickedFolder !== undefined) {
            setLocation(pickedFolder);
        }
    }, [pickedFolder]);
    const targets = (
        <SelectField id="new-target" label={t('Target')} value={target}
            options={[['folder', t('Folder')], ['container', t('Container registry')], ['azure', t('Azure App Service')]]}
            onChange={value => setTarget(value === 'container' || value === 'azure' ? value : 'folder')} />
    );
    if (target === 'azure') {
        return (
            <>
                {targets}
                <AzureForm init={init} account={azureAccount} apps={azureApps} api={api} onCancel={onCancel} />
            </>
        );
    }
    if (target === 'container') {
        return (
            <>
                {targets}
                <ContainerForm init={init} initial={init.newContainer} title={t('Publish to a container registry')} submit={t('Finish')}
                    onSave={onFinishContainer} onCancel={onCancel} />
            </>
        );
    }
    return (
        <section>
            {targets}
            <h2>{t('Publish to a folder')}</h2>
            <p className="note">{t('Publishes the app to a local folder or file share, for copying to a server.')}</p>
            <FolderField id="new-location" label={t('Folder location')} value={location} onChange={setLocation} onBrowse={() => onBrowse(location)} />
            <div className="buttons">
                {onCancel && <button className="action" onClick={onCancel}>{t('Cancel')}</button>}
                <button className="action primary" disabled={!location.trim()} onClick={() => onFinish(location.trim())}>{t('Finish')}</button>
            </div>
        </section>
    );
};

/** Where the image of a container registry profile goes */
const containerTarget = (container: ContainerSettings) => container.archiveOutputPath
    ? t('Container image file (.tar.gz)')
    : container.registry ? t('Container registry') : t('Local Docker or Podman');

const ContainerSummary: React.FC<{ profile: PublishProfileView; container: ContainerSettings; status?: Status; api: PublishApi }> = ({ profile, container, status, api }) => {
    const registry = container.registry.trim();
    const pushes = !!registry && !container.archiveOutputPath;
    const azure = /^([^.]+)\.azurecr\.io$/i.exec(registry)?.[1];
    const copy = <a className="link" onClick={() => api.postMessage({ type: 'copyImageName', profile: profile.name })}>{t('Copy image name')}</a>;
    const done = container.archiveOutputPath
        ? <>{t('Saved {0}.', profile.archiveFile ?? '')} <a className="link" onClick={() => api.postMessage({ type: 'openFolder', profile: profile.name })}>{t('Open folder')}</a></>
        : registry
            ? <>{t('Pushed {0}.', profile.image ?? '')} {copy}</>
            : <>{t('Loaded {0} into the local Docker or Podman.', profile.image ?? '')} {copy}</>;
    return (
        <>
            {status?.kind === 'publishing' && <div className="status">{t('Publishing... the output is in the terminal.')}</div>}
            {status?.kind === 'published' && (status.succeeded
                ? <div className="status ok">{done}</div>
                : <div className="status failed">
                    {t('Publish failed. See the terminal and the Error List.')}
                    {pushes && <> {t('If the registry refused the sign-in, sign in first: docker login {0} or podman login {0}.', registry)}</>}
                    {pushes && azure && <> {t('For Azure Container Registry: az acr login -n {0}.', azure)}</>}
                </div>)}
            {!status && <div className="status">{profile.lastPublished ? t('Last published {0}.', new Date(profile.lastPublished).toLocaleString()) : t('Ready to publish.')}</div>}
            <dl className="summary">
                <dt>{t('Target')}</dt><dd>{containerTarget(container)}</dd>
                {container.archiveOutputPath
                    ? <><dt>{t('Image file')}</dt><dd>{profile.archiveFile}</dd></>
                    : <><dt>{t('Registry')}</dt><dd>{registry || t('Local Docker or Podman')}</dd></>}
                <dt>{t('Image')}</dt><dd>{profile.image}</dd>
                <dt>{t('Base image')}</dt><dd>{container.baseImage ?? t('Default (inferred from the project)')}</dd>
                <dt>{t('Target runtime')}</dt><dd>{container.runtimeIdentifier}</dd>
                <dt>{t('Configuration')}</dt><dd>{container.configuration}</dd>
            </dl>
        </>
    );
};

const AzureSummary: React.FC<{ profile: PublishProfileView; azure: AzureSettings; status?: Status; api: PublishApi }> = ({ profile, azure, status, api }) => {
    const { settings } = profile;
    const openSite = <a className="link" onClick={() => api.postMessage({ type: 'openSite', profile: profile.name })}>{t('Open site')}</a>;
    return (
        <>
            {status?.kind === 'publishing' && <div className="status">{status.step ?? t('Publishing... the output is in the terminal.')}</div>}
            {status?.kind === 'published' && (status.succeeded
                ? <div className="status ok">{status.siteUrl ? <>{t('Published to {0}.', status.siteUrl)} {openSite}</> : t('Published.')}</div>
                : <div className="status failed">{status.reason ?? t('Publish failed. See the terminal and the Error List.')}</div>)}
            {!status && <div className="status">{profile.lastPublished ? t('Last published {0}.', new Date(profile.lastPublished).toLocaleString()) : t('Ready to publish.')}</div>}
            <dl className="summary">
                <dt>{t('Target')}</dt><dd>{azure.linux ? t('Azure App Service (Linux)') : t('Azure App Service (Windows)')}</dd>
                <dt>{t('App')}</dt><dd>{azure.slot ? t('{0} (slot {1})', azure.appName, azure.slot) : azure.appName}</dd>
                {azure.resourceGroup && <><dt>{t('Resource group')}</dt><dd>{azure.resourceGroup}</dd></>}
                {azure.subscriptionId && <><dt>{t('Subscription')}</dt><dd>{azure.subscriptionId}</dd></>}
                {azure.siteUrl && <><dt>{t('Site URL')}</dt><dd>{azure.siteUrl}</dd></>}
                <dt>{t('Deploy with')}</dt><dd>{azure.method === 'MSDeploy' ? t('Zip deploy (the profile names Web Deploy, which Visual Studio uses)') : t('Zip deploy')}</dd>
                <dt>{t('Configuration')}</dt><dd>{settings.configuration}</dd>
                <dt>{t('Target framework')}</dt><dd>{settings.targetFramework ?? t('Default')}</dd>
                <dt>{t('Deployment mode')}</dt><dd>{settings.selfContained ? t('Self-contained') : t('Framework-dependent')}</dd>
                <dt>{t('Target runtime')}</dt><dd>{settings.runtimeIdentifier ?? t('Portable')}</dd>
            </dl>
        </>
    );
};

const Summary: React.FC<{ profile: PublishProfileView; status?: Status; api: PublishApi }> = ({ profile, status, api }) => {
    const openProfile = <a className="link" onClick={() => api.postMessage({ type: 'openProfile', profile: profile.name })}>{t('Open .pubxml')}</a>;
    if (profile.target === 'Azure' && profile.azure) {
        return <AzureSummary profile={profile} azure={profile.azure} status={status} api={api} />;
    }
    if (profile.target === 'Container' && profile.container) {
        return <ContainerSummary profile={profile} container={profile.container} status={status} api={api} />;
    }
    if (profile.target === 'Dockerfile') {
        return (
            <p className="note">
                {t('This profile builds the image from a Dockerfile with Visual Studio\'s container tools, which dotnet publish can\'t do. Publish it from Visual Studio, or build the image with docker build or podman build.')}{' '}
                {openProfile}
            </p>
        );
    }
    if (profile.target !== 'Folder') {
        return (
            <p className="note">
                {t('This profile publishes with {0} (FTP or IIS), which is not supported yet.', profile.target)}{' '}
                {t('Visual Studio can publish it.')} {openProfile}
            </p>
        );
    }
    const { settings } = profile;
    return (
        <>
            {status?.kind === 'publishing' && <div className="status">{t('Publishing... the output is in the terminal.')}</div>}
            {status?.kind === 'published' && (status.succeeded
                ? <div className="status ok">{t('Published.')} <a className="link" onClick={() => api.postMessage({ type: 'openFolder', profile: profile.name })}>{t('Open folder')}</a></div>
                : <div className="status failed">{t('Publish failed. See the terminal and the Error List.')}</div>)}
            {!status && <div className="status">{profile.lastPublished ? t('Last published {0}.', new Date(profile.lastPublished).toLocaleString()) : t('Ready to publish.')}</div>}
            <dl className="summary">
                <dt>{t('Target')}</dt><dd>{t('Folder')}</dd>
                <dt>{t('Target location')}</dt><dd>{profile.publishFolder}</dd>
                <dt>{t('Configuration')}</dt><dd>{settings.configuration}</dd>
                <dt>{t('Target framework')}</dt><dd>{settings.targetFramework ?? t('Default')}</dd>
                <dt>{t('Deployment mode')}</dt><dd>{settings.selfContained ? t('Self-contained') : t('Framework-dependent')}</dd>
                <dt>{t('Target runtime')}</dt><dd>{settings.runtimeIdentifier ?? t('Portable')}</dd>
                <dt>{t('File publish options')}</dt><dd>{fileOptions(settings)}</dd>
            </dl>
        </>
    );
};

/** Profiles this extension publishes: Folder, container registries with the .NET SDK's build, and Azure App Service */
const runnable = (profile: PublishProfileView) => profile.target === 'Folder' || (profile.target === 'Container' && !!profile.container)
    || (profile.target === 'Azure' && !!profile.azure);

export const App: React.FC<{ api: PublishApi }> = ({ api }) => {
    const [init, setInit] = useState<PublishInit>();
    const [selected, setSelected] = useState<string>();
    const [mode, setMode] = useState<'summary' | 'settings' | 'new'>('summary');
    const [status, setStatus] = useState<Record<string, Status>>({});
    const [pickedFolder, setPickedFolder] = useState<string>();
    const [error, setError] = useState<string>();
    const [azureAccount, setAzureAccount] = useState<AzureAccountState>();
    const [azureApps, setAzureApps] = useState<AzureAppsState>();

    /** The profiles read again. A result is for the settings it ran with: a profile saved with other settings since drops it (a .tar.gz saved, then a registry: the tab said Pushed) */
    const showProfiles = (payload: PublishInit) => {
        setInit(previous => {
            const settingsOf = (data: PublishInit | undefined, name: string) => {
                const found = data?.profiles.find(p => p.name === name);
                return found ? JSON.stringify([found.target, found.settings, found.container, found.azure]) : undefined;
            };
            setStatus(current => Object.fromEntries(Object.entries(current)
                .filter(([name, kept]) => kept.kind === 'publishing' || settingsOf(previous, name) === settingsOf(payload, name))));
            return payload;
        });
    };

    useHostMessages<PublishMessage>({
        init: message => {
            showProfiles(message.payload);
            setSelected(current => message.payload.selected
                ?? (message.payload.profiles.some(p => p.name === current) ? current : message.payload.profiles[0]?.name));
            setMode('summary');
            setPickedFolder(undefined);
            setError(undefined);
        },
        changed: message => {
            // Changed on disk: what the user does stays (the selected profile, settings being edited, a new profile being made)
            showProfiles(message.payload);
            if (!message.payload.profiles.some(p => p.name === selected)) {
                // The selected profile is gone (deleted, renamed): its settings with it
                setSelected(message.payload.profiles[0]?.name);
                setMode(current => current === 'new' ? 'new' : 'summary');
                setPickedFolder(undefined);
            }
        },
        publishing: message => {
            setStatus(current => ({ ...current, [message.profile]: { kind: 'publishing', ...(message.step ? { step: message.step } : {}) } }));
        },
        published: message => {
            setStatus(current => ({ ...current, [message.profile]: {
                kind: 'published', succeeded: message.succeeded,
                ...(message.siteUrl ? { siteUrl: message.siteUrl } : {}), ...(message.reason ? { reason: message.reason } : {}),
            } }));
        },
        azureAccount: message => {
            setAzureAccount({ account: message.account, source: message.source, subscriptions: message.subscriptions, error: message.error });
        },
        azureApps: message => {
            setAzureApps({ subscriptionId: message.subscriptionId, apps: message.apps, error: message.error });
        },
        folderPicked: message => {
            setPickedFolder(message.path);
        },
        error: message => {
            setError(message.message);
        },
    });
    useEffect(() => {
        api.postMessage({ type: 'ready' });
    }, [api]);

    if (!init) {
        return <h1>{t('Publish')}</h1>;
    }
    const profile = init.profiles.find(p => p.name === selected);
    const browse = (current: string) => {
        setPickedFolder(undefined);
        api.postMessage({ type: 'browseFolder', current });
    };
    const publishing = profile && status[profile.name]?.kind === 'publishing';

    return (
        <>
            <h1>{t('Publish {0}', init.projectName)}</h1>
            {error && <div className="error">{error}</div>}
            {!profile || mode === 'new' ? (
                <NewProfile init={init} pickedFolder={pickedFolder} onBrowse={browse}
                    onFinish={publishDir => api.postMessage({ type: 'createProfile', publishDir })}
                    onFinishContainer={settings => api.postMessage({ type: 'createContainerProfile', settings })}
                    onCancel={profile ? () => setMode('summary') : undefined}
                    azureAccount={azureAccount} azureApps={azureApps} api={api} />
            ) : mode === 'settings' && profile.container ? (
                <ContainerForm key={profile.name} init={init} initial={profile.container} title={t('Profile settings')} submit={t('Save')}
                    onSave={settings => api.postMessage({ type: 'saveContainerSettings', profile: profile.name, settings })}
                    onCancel={() => setMode('summary')} />
            ) : mode === 'settings' && profile.azure ? (
                <SettingsForm key={profile.name} init={init} initial={profile.settings} onBrowse={browse} azure
                    onSave={({ configuration, targetFramework, selfContained, runtimeIdentifier }) =>
                        api.postMessage({ type: 'saveAzureSettings', profile: profile.name, settings: { configuration, targetFramework, selfContained, runtimeIdentifier } })}
                    onCancel={() => setMode('summary')} />
            ) : mode === 'settings' ? (
                <SettingsForm key={profile.name} init={init} initial={profile.settings} pickedFolder={pickedFolder} onBrowse={browse}
                    onSave={settings => api.postMessage({ type: 'saveSettings', profile: profile.name, settings })}
                    onCancel={() => setMode('summary')} />
            ) : (
                <section>
                    <div className="toolbar">
                        <Select aria-label={t('Publish profile')} value={profile.name} onChange={setSelected}
                            options={init.profiles.map(p => ({ value: p.name, label: p.name }))} />
                        <button className="action primary" disabled={publishing || !runnable(profile)}
                            onClick={() => api.postMessage({ type: 'publish', profile: profile.name })}>
                            {publishing ? t('Publishing...') : t('Publish')}
                        </button>
                        <button className="action" onClick={() => setMode('new')}>{t('New profile')}</button>
                    </div>
                    <div className="toolbar">
                        <a className="link" onClick={() => api.postMessage({ type: 'renameProfile', profile: profile.name })}>{t('Rename')}</a>
                        <a className="link" onClick={() => api.postMessage({ type: 'deleteProfile', profile: profile.name })}>{t('Delete')}</a>
                        <a className="link" onClick={() => api.postMessage({ type: 'openProfile', profile: profile.name })}>{t('Open .pubxml')}</a>
                    </div>
                    <Summary profile={profile} status={status[profile.name]} api={api} />
                    {runnable(profile) && (
                        <button className="action" onClick={() => { setPickedFolder(undefined); setMode('settings'); }}>{t('Show all settings')}</button>
                    )}
                </section>
            )}
        </>
    );
};
