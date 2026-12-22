import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Panels, TextField, Button, Icon } from 'vscrui';
import { Select } from '../shared/Select';
import { LoadingBar } from '../shared/LoadingBar';
import { t } from '../shared/i18n';
import { VersionUtils } from '../../services/shared/versionUtils';
import { toolCommandLine } from '../../services/tools/toolCommandLine';
import type { DotnetToolsMessage, DotnetToolsState, ToolRow, ToolScope } from '../../types/dotnetTools';
import { PackageList } from './components/PackageList';
import { TwoPanel } from './components/TwoPanel';
import NugetHeader from './components/NugetHeader';
import NugetDetails from './components/NugetDetails';
import { LabelledCheckbox } from './components/LabelledCheckbox';
import { installationsOf, matchesFilter, newestVersion, toolAction, toolUpdates } from './toolsView';
import { sendToolsRequest } from './toolsHost';

type Tab = 'browse' | 'installed' | 'updates';

const rowKey = (row: ToolRow) => `${row.id.toLowerCase()}|${row.scope ?? ''}`;
const commandsKey = (id: string, version: string) => `${id.toLowerCase()}@${version.toLowerCase()}`;

function scopeLabel(row: ToolRow): string | undefined {
    if (row.scope === 'local') {
        return row.restored === false ? t('Repository (tool manifest), not restored') : t('Repository (tool manifest)');
    }
    return row.scope === 'global' ? t('Global (for me only)') : undefined;
}

/**
 * Manage .NET Tools: Browse, Installed and Updates as in the NuGet manager, with its lists and details, for NuGet packages
 * of type DotnetTool. A tool is installed for the repository (its tool manifest) or globally.
 */
export const ToolsApp: React.FC = () => {
    const [state, setState] = useState<DotnetToolsState | null>(null);
    const [activeTab, setActiveTab] = useState<Tab>('installed');
    const [searchTerm, setSearchTerm] = useState('');
    const [source, setSource] = useState('');
    const [results, setResults] = useState<ToolRow[]>([]);
    const [searching, setSearching] = useState(false);
    const [hasSearched, setHasSearched] = useState(false);
    const searchRequest = useRef(0);
    const [filter, setFilter] = useState('');
    const [includePrerelease, setIncludePrerelease] = useState(false);
    const [selected, setSelected] = useState<ToolRow | null>(null);
    const [selectedIndex, setSelectedIndex] = useState(-1);
    const selectedItemRef = useRef<HTMLDivElement>(null);
    const [version, setVersion] = useState('');
    const [scope, setScope] = useState<ToolScope>('local');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [commands, setCommands] = useState<Map<string, string[]>>(new Map());
    const requestedCommands = useRef(new Set<string>());

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const message = event.data as DotnetToolsMessage;
            switch (message.type) {
                case 'state':
                    setState(message.state);
                    break;
                case 'searchResults':
                    // The answer of an older search must not replace the newer one's
                    if (message.requestId === searchRequest.current) {
                        setResults(message.results);
                        setSearching(false);
                        setError(message.error ?? null);
                    }
                    break;
                case 'commands':
                    setCommands(previous => new Map(previous).set(commandsKey(message.id, message.version), message.commands));
                    break;
                case 'busy':
                    setBusy(message.busy);
                    break;
                case 'error':
                    setError(message.message);
                    setBusy(false);
                    setSearching(false);
                    break;
            }
        };
        window.addEventListener('message', onMessage);
        sendToolsRequest({ type: 'ready' });
        return () => window.removeEventListener('message', onMessage);
    }, []);

    const search = (query = searchTerm, from = source) => {
        const requestId = ++searchRequest.current;
        setSearching(true);
        setHasSearched(true);
        sendToolsRequest({ type: 'search', query: query.trim(), source: from, requestId });
    };

    // Browse opens with the most downloaded tools, as Visual Studio's Browse opens with the most downloaded packages
    useEffect(() => {
        if (activeTab === 'browse' && !hasSearched) {
            search('', source);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab]);

    const installed = useMemo(() => state?.installed ?? [], [state]);
    const lists: Record<Tab, ToolRow[]> = {
        browse: results,
        // The installed version on the right, not the newest
        installed: [...installed.filter(row => row.scope === 'local'), ...installed.filter(row => row.scope !== 'local')]
            .filter(row => matchesFilter(row, filter)).map(row => ({ ...row, versions: undefined })),
        updates: toolUpdates(installed, includePrerelease).filter(row => matchesFilter(row, filter)),
    };
    const list = lists[activeTab];

    const select = (row: ToolRow, index: number) => {
        setSelected(row);
        setSelectedIndex(index);
        const known = row.scope ? row : undefined;
        const fullRow = installed.find(other => rowKey(other) === rowKey(row)) ?? row;
        setScope(known?.scope ?? 'local');
        setVersion(activeTab === 'updates' ? newestVersion(fullRow, includePrerelease) ?? row.currentVersion
            : activeTab === 'installed' ? row.currentVersion
                : newestVersion(row, includePrerelease) ?? row.currentVersion);
    };

    // A refresh (after an install) replaces the rows: the selection follows its tool
    useEffect(() => {
        if (!selected) {
            return;
        }
        const index = list.findIndex(row => rowKey(row) === rowKey(selected));
        if (index >= 0) {
            setSelected(list[index]);
            setSelectedIndex(index);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state, results]);

    const changeTab = (tab: string) => {
        setActiveTab(tab as Tab);
        setSelected(null);
        setSelectedIndex(-1);
    };

    const onKeyDown = (event: React.KeyboardEvent) => {
        if (list.length === 0 || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
            return;
        }
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? (selectedIndex + 1) % list.length : (selectedIndex - 1 + list.length) % list.length;
        select(list[next], next);
    };

    // Details: the full row (versions, description) of the selected tool
    const details: ToolRow | null = selected ? (installed.find(row => rowKey(row) === rowKey(selected)) ?? selected) : null;
    const installations = details ? installationsOf(installed, details.id) : {};
    const installation = installations[scope];
    const action = details ? toolAction(installation, version || details.currentVersion) : 'install';
    const shownVersion = version || details?.currentVersion || '';
    const knownCommands = installation && installation.currentVersion.toLowerCase() === shownVersion.toLowerCase()
        ? installation.commands
        : details ? commands.get(commandsKey(details.id, shownVersion)) : undefined;

    // The commands of a version that is not installed: from its package
    useEffect(() => {
        if (!details || knownCommands || !shownVersion) {
            return;
        }
        const key = commandsKey(details.id, shownVersion);
        if (!requestedCommands.current.has(key)) {
            requestedCommands.current.add(key);
            sendToolsRequest({ type: 'commands', id: details.id, version: shownVersion, source: details.source });
        }
    }, [details, knownCommands, shownVersion]);

    const versionOptions = (row: ToolRow) => {
        const versions = (row.versions ?? []).filter(VersionUtils.includePrerelease(includePrerelease)).sort(VersionUtils.compare);
        const all = versions.includes(row.currentVersion) || !row.currentVersion ? versions : [row.currentVersion, ...versions];
        return all.map(v => ({ value: v, label: v === installation?.currentVersion ? t('{0} (installed)', v) : v }));
    };

    const readmes = useMemo(() => new Map([...installed, ...results].filter(row => row.readmeUrl).map(row => [row.id.toLowerCase(), row.readmeUrl!])), [installed, results]);

    const detailsPanel = (row: ToolRow) => (
        <>
            <NugetHeader selectedPackage={row} />
            <div style={{
                background: 'var(--vscode-panel-background)', border: '1px solid var(--vscode-panel-border)', borderRadius: '4px',
                padding: '8px 16px', marginBottom: '16px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px',
            }}>
                {(['local', 'global'] as const).map(where => installations[where] && (
                    <div key={where}>
                        {where === 'local'
                            ? t('Installed for the repository: {0}', installations[where]!.currentVersion)
                            : t('Installed globally: {0}', installations[where]!.currentVersion)}
                        {where === 'local' && installations[where]!.restored === false && ` ${t('(not restored on this machine)')}`}
                    </div>
                ))}
                <div role="radiogroup" aria-label={t('Install for')} style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span>{t('Install for:')}</span>
                    {(['local', 'global'] as const).map(where => (
                        <label key={where} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <input type="radio" name="tool-scope" checked={scope === where} disabled={busy} onChange={() => setScope(where)} />
                            {where === 'local' ? t('Repository (tool manifest)') : t('Global (for me only)')}
                        </label>
                    ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ flex: 1 }}>{t('Version:')}</span>
                    <div style={{ flex: 1, maxWidth: '200px' }}>
                        <Select aria-label={t('Version')} value={shownVersion} options={versionOptions(row)} disabled={busy} onChange={setVersion} />
                    </div>
                    <Button
                        style={{ width: '120px', justifyContent: 'center' }}
                        appearance="primary"
                        disabled={busy || action === 'installed'}
                        onClick={() => sendToolsRequest(action === 'update'
                            ? { type: 'update', id: row.id, scope, version: shownVersion, from: installation!.currentVersion }
                            : { type: 'install', id: row.id, version: shownVersion, scope })}
                    >
                        {action === 'update' ? t('Update') : action === 'installed' ? t('Installed') : t('Install')}
                    </Button>
                </div>
                {installation && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <Button style={{ width: '120px', justifyContent: 'center' }} appearance="secondary" disabled={busy}
                            onClick={() => sendToolsRequest({ type: 'uninstall', id: row.id, scope })}>
                            {t('Uninstall')}
                        </Button>
                    </div>
                )}
                <div>
                    <div style={{ fontWeight: 600, marginBottom: '4px' }}>{t('Commands')}</div>
                    {knownCommands === undefined
                        ? <span style={{ color: 'var(--vscode-descriptionForeground)' }}>{t('Reading the commands from the package...')}</span>
                        : knownCommands.length === 0
                            ? <span style={{ color: 'var(--vscode-descriptionForeground)' }}>{t('Not known (the package could not be read).')}</span>
                            : knownCommands.map(command => <div key={command}><code>{toolCommandLine(scope, command)}</code></div>)}
                </div>
            </div>
            <NugetDetails selectedPackage={row} packageReadmes={readmes} />
        </>
    );

    const toolList = (tab: Tab, packages: ToolRow[], title: string, emptyMessage: string, indexOffset = 0) => (
        <PackageList
                    packages={packages}
                    loading={tab === 'browse' ? searching : !state || (tab === 'updates' && !state.complete)}
                    includePrerelease={includePrerelease}
                    emptyMessage={emptyMessage}
                    loadingMessage={tab === 'browse' ? t('Searching for .NET tools...') : t('Reading the .NET tools...')}
                    searchTerm={searchTerm}
                    hasSearched={hasSearched && tab === 'browse'}
                    selectedIndex={selectedIndex}
                    selectedPackage={selected}
                    selectedItemRef={selectedItemRef}
                    onPackageSelect={(pkg, index) => select(pkg as ToolRow, index)}
                    getPackageIconUrl={pkg => pkg.iconUrl ?? ''}
                    getNote={pkg => {
                        const row = pkg as ToolRow;
                        if (tab !== 'browse') {
                            return scopeLabel(row);
                        }
                        const found = installationsOf(installed, row.id);
                        const where = [found.local && t('repository {0}', found.local.currentVersion), found.global && t('global {0}', found.global.currentVersion)].filter(Boolean);
                        return where.length ? t('Installed: {0}', where.join(', ')) : undefined;
                    }}
                    getKey={pkg => rowKey(pkg as ToolRow)}
                    showUpdateInfo={tab === 'updates'}
                    getVersionChangeText={pkg => `v${pkg.currentVersion} → v${newestVersion(pkg as ToolRow, includePrerelease) ?? pkg.currentVersion}`}
                    title={title}
                    indexOffset={indexOffset}
        />
    );

    // Installed: the repository's tools and the global ones in two sections, as the NuGet manager has Top-level and Transitive packages
    const installedSections = () => {
        const repository = lists.installed.filter(row => row.scope === 'local');
        const global = lists.installed.filter(row => row.scope !== 'local');
        return (
            <>
                {toolList('installed', repository, t('Repository tools (tool manifest)'), t('No tools in the tool manifest'))}
                {toolList('installed', global, t('Global tools (for me only)'), t('No global tools'), repository.length)}
            </>
        );
    };

    const listView = (tab: Tab) => (
        <TwoPanel
            onKeyDown={onKeyDown}
            selection={activeTab === tab ? details : null}
            left={tab === 'installed' ? installedSections()
                : toolList(tab, lists[tab], tab === 'browse' ? t('Browse') : t('Updates'), tab === 'browse' ? t('No .NET tools found') : t('All .NET tools are up to date'))}
        >
            {detailsPanel}
        </TwoPanel>
    );

    const sourceOptions = [{ value: '', label: t('All') }, ...(state?.sources ?? []).map(name => ({ value: name, label: name }))];
    const toolbar = (tab: Tab) => (
        <div style={{ paddingBottom: '12px', borderBottom: '1px solid var(--vscode-panel-border)' }}>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                {tab === 'browse' ? (
                    <>
                        <TextField
                            placeholder={t('Search for .NET tools...')}
                            value={searchTerm}
                            onChange={setSearchTerm}
                            onKeyDown={event => { if (event.key === 'Enter') { search(); } }}
                            style={{ flex: 1 }}
                        />
                        <Button onClick={() => search()} disabled={searching} appearance="primary" aria-label={t('Search')}><Icon name="search" /></Button>
                    </>
                ) : (
                    <TextField placeholder={t('Filter .NET tools...')} value={filter} onChange={setFilter} style={{ flex: 1 }} />
                )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                {tab === 'browse' && (
                    <>
                        <label htmlFor="tools-source" style={{ fontSize: '13px' }}>{t('Package source:')}</label>
                        <Select id="tools-source" aria-label={t('Package source')} value={source} options={sourceOptions}
                            onChange={value => { setSource(value); search(searchTerm, value); }} />
                        <span style={{ width: '8px' }} />
                    </>
                )}
                <LabelledCheckbox checked={includePrerelease} onChange={setIncludePrerelease}>{t('Include prerelease')}</LabelledCheckbox>
                <Button appearance="secondary" aria-label={t('Refresh')} disabled={busy} onClick={() => sendToolsRequest({ type: 'refresh' })}><Icon name="refresh" /></Button>
            </div>
        </div>
    );

    const tabView = (tab: Tab) => (
        <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }}>
            {toolbar(tab)}
            {listView(tab)}
        </div>
    );

    const unrestored = installed.filter(row => row.scope === 'local' && row.restored === false);
    const manifest = state?.manifests[0];

    return (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', position: 'relative', color: 'var(--vscode-foreground, var(--vscode-editor-foreground))' }}>
            <style>{`
                .nuget-panels { display: flex; flex-direction: column; flex-grow: 1; min-height: 0; }
                .nuget-panels .vscrui-panels__tablist { display: flex; align-self: flex-start; flex: none; }
                .nuget-panels .vscrui-panels__views { display: flex; flex-direction: row; flex-grow: 1; min-height: 0; }
                .nuget-panels .vscrui-view:not([hidden]) { display: flex; flex-grow: 1; min-height: 0; min-width: 0; }
                .nuget-panels [role="tab"] { border-bottom: 2px solid transparent; }
                .nuget-panels [role="tab"][aria-selected="true"] { border-bottom: 2px solid var(--vscode-focusBorder) !important; }
            `}</style>
            <LoadingBar visible={busy || !state || searching} />
            {state && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 12px', fontSize: '12px', color: 'var(--vscode-descriptionForeground)' }}>
                    <span style={{ flex: 1 }}>
                        {manifest
                            ? <>{t('Tool manifest:')} <a href="#" onClick={event => { event.preventDefault(); sendToolsRequest({ type: 'openManifest', path: manifest }); }}>{manifest}</a></>
                            : t('This repository has no .NET tools yet (no tool manifest). Installing a tool for the repository creates the manifest in {0}.', state.repository)}
                    </span>
                    {unrestored.length > 0 && (
                        <>
                            <span>{t('Not restored on this machine: {0}', unrestored.map(row => row.id).join(', '))}</span>
                            <Button appearance="secondary" disabled={busy} onClick={() => sendToolsRequest({ type: 'restore' })}>{t('Restore Tools')}</Button>
                        </>
                    )}
                </div>
            )}
            {error && (
                <div role="alert" style={{
                    display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 12px', fontSize: '12px',
                    background: 'var(--vscode-inputValidation-errorBackground)', border: '1px solid var(--vscode-inputValidation-errorBorder)',
                }}>
                    <span style={{ flex: 1 }}>{error}</span>
                    <Button onClick={() => setError(null)} appearance="secondary">{t('Dismiss')}</Button>
                </div>
            )}
            <Panels
                className="nuget-panels"
                tabs={[{ id: 'browse', label: t('Browse') }, { id: 'installed', label: t('Installed') }, { id: 'updates', label: t('Updates') }]}
                views={(['browse', 'installed', 'updates'] as const).map(tab => ({ id: tab, content: tabView(tab) }))}
                activeTab={activeTab}
                onTabChange={changeTab}
            />
        </div>
    );
};
