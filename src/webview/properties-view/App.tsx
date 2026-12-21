import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
    ProjectPropertiesMessage, ProjectPropertiesRequest, ProjectPropertiesState, PropertyStatus,
} from '../../types/projectProperties';
import { PROPERTY_CATALOG, PROPERTY_PAGES, type PropertyPage } from '../../services/project/properties/propertyCatalog';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { PropertyField } from './PropertyField';
import { ProfilesPage } from './ProfilesPage';
import { BuildEventField } from './BuildEventField';

export interface ProjectPropertiesApi {
    postMessage(message: ProjectPropertiesRequest): void;
}

// The tab's own look on top of the form shell (TemplateWizardWebview): Visual Studio's project designer, pages in a
// list on the left, groups as headed sections, label left and field right, in VS Code's theme colours
const CSS = `
.pp-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 20px; margin: 16px 0 4px; }
.pp-header h1 { margin: 0; }
.pp-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; color: var(--vscode-descriptionForeground); }
.pp-meta .pp-select { min-width: 140px; }
.pp-evaluation { margin: 4px 0 12px; color: var(--vscode-descriptionForeground); }
.pp-evaluation.failed { color: var(--vscode-errorForeground); }
.pp-layout { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 24px; align-items: start; margin-top: 12px; }
.pp-tabs { display: flex; flex-direction: column; position: sticky; top: 8px; border-right: 1px solid var(--vscode-panel-border); padding-right: 8px; }
.pp-tabs [role=tab] { text-align: left; padding: 6px 12px; border: none; border-left: 2px solid transparent; background: none; color: inherit; font: inherit; cursor: pointer; }
.pp-tabs [role=tab]:hover { background: var(--vscode-list-hoverBackground); }
.pp-tabs [role=tab][aria-selected=true] { border-left-color: var(--vscode-focusBorder); background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground, inherit); font-weight: 600; }
.pp-tabs [role=tab]:focus-visible, [role=option]:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
[role=tabpanel]:focus-visible { outline: none; }
.pp-group { margin-bottom: 20px; }
.pp-group h2, .pp-profile h3 { font-size: 1.1em; font-weight: 600; margin: 4px 0 4px; padding-bottom: 4px; border-bottom: 1px solid var(--vscode-settings-headerBorder, var(--vscode-panel-border)); }
.pp-profile h3 { font-size: 1em; }
.pp-field { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 4px 16px; padding: 8px 0; }
.pp-label label { font-weight: 600; }
.pp-tag { display: block; font-family: var(--vscode-editor-font-family); font-size: 0.85em; color: var(--vscode-descriptionForeground); margin-top: 2px; }
.pp-control { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.pp-control input[type=text], .pp-control textarea { flex: 1 1 260px; min-width: 0; max-width: 520px; }
.pp-control textarea { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; padding: 4px 6px; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size, inherit); resize: vertical; }
.pp-control textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
.pp-control input[readonly] { color: var(--vscode-disabledForeground); }
.pp-select { width: 220px; }
.pp-badge { font-size: 0.8em; padding: 1px 7px; border-radius: 9px; border: 1px solid var(--vscode-panel-border); white-space: nowrap; color: var(--vscode-descriptionForeground); }
.pp-badge.origin-declared { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); border-color: transparent; }
.pp-badge.origin-overridden, .pp-badge.origin-conditioned { border-color: var(--vscode-editorWarning-foreground, var(--vscode-panel-border)); }
.pp-description, .pp-note, .pp-hint { font-size: 0.9em; line-height: 1.4; margin-top: 4px; }
.pp-description { color: var(--vscode-descriptionForeground); }
.pp-hint { color: var(--vscode-descriptionForeground); }
.pp-note code, .pp-description code { font-family: var(--vscode-editor-font-family); }
.pp-body .error { margin: 6px 0 0; }
button.link { background: none; border: none; padding: 0; font: inherit; white-space: nowrap; color: var(--vscode-textLink-foreground); cursor: pointer; }
button.link:hover { text-decoration: underline; color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground)); }
button.link:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
.pp-profiles { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 20px; align-items: start; }
.pp-profile-list { list-style: none; margin: 0; padding: 2px; border: 1px solid var(--vscode-panel-border); min-height: 60px; }
.pp-profile-list [role=option] { padding: 4px 8px; cursor: pointer; }
.pp-profile-list [role=option]:hover { background: var(--vscode-list-hoverBackground); }
.pp-profile-list [role=option][aria-selected=true] { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
.pp-profile-list .error { margin: 4px 0 0; }
.pp-name-edit { padding: 4px; }
.pp-name-edit input { width: 100%; }
.pp-confirm { align-items: center; }
.pp-profile .pp-field { grid-template-columns: 180px minmax(0, 1fr); }
/* A narrow tab (a small screen, the editor split): the profile list above the profile, then each label above its control, as Visual
   Studio's property pages do; the controls ran out of their column */
@media (max-width: 900px) {
    .pp-profiles { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
    .pp-field, .pp-profile .pp-field { grid-template-columns: minmax(0, 1fr); }
}
`;

const emptyStatus = (tag: string): PropertyStatus => ({ tag, origin: 'unknown', value: '', editable: false, canOverride: false });

/** The tag a request's answer (writeResult) comes back under */
function resultTag(request: ProjectPropertiesRequest): string | undefined {
    switch (request.type) {
        case 'setProperty':
        case 'overrideProperty':
        case 'clearProperty':
            return request.tag;
        case 'setBuildEvent':
            return `buildEvent:${request.event}`;
        case 'addProfile':
        case 'renameProfile':
        case 'duplicateProfile':
        case 'deleteProfile':
        case 'setProfileFields':
            return 'profile:';
        default:
            return undefined;
    }
}

/** Visual Studio's project Properties: the pages Application, Build, Package and Debug of one project */
export const App: React.FC<{ api: ProjectPropertiesApi }> = ({ api }) => {
    const [state, setState] = useState<ProjectPropertiesState>();
    const [page, setPage] = useState(0);
    const [results, setResults] = useState<Record<string, string>>({});
    // The project file line a refused property write points at
    const [lines, setLines] = useState<Record<string, number>>({});
    const tabs = useRef<Array<HTMLButtonElement | null>>([]);

    useEffect(() => {
        const onMessage = (event: MessageEvent<ProjectPropertiesMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'state':
                    setState(message.state);
                    break;
                case 'writeResult':
                    setResults(previous => {
                        const next = { ...previous };
                        if (message.ok) {
                            delete next[message.tag];
                        } else {
                            next[message.tag] = t(message.message ?? 'The change was not written.', ...(message.messageArgs ?? []));
                        }
                        return next;
                    });
                    setLines(previous => {
                        const { [message.tag]: _old, ...next } = previous;
                        return !message.ok && message.line !== undefined ? { ...next, [message.tag]: message.line } : next;
                    });
                    break;
            }
        };
        window.addEventListener('message', onMessage);
        api.postMessage({ type: 'ready' });
        return () => window.removeEventListener('message', onMessage);
    }, [api]);

    // A new request replaces the answer to the previous one: its refusal is no longer shown
    const post = useCallback((request: ProjectPropertiesRequest) => {
        const tag = resultTag(request);
        if (tag) {
            setResults(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => tag === 'profile:' ? !key.startsWith(tag) : key !== tag)));
        }
        api.postMessage(request);
    }, [api]);

    if (!state) {
        return <h1>{t('Properties')}</h1>;
    }

    const select = (index: number) => {
        const wrapped = (index + PROPERTY_PAGES.length) % PROPERTY_PAGES.length;
        setPage(wrapped);
        tabs.current[wrapped]?.focus();
    };
    const onTabKey = (e: React.KeyboardEvent) => {
        const moves: Record<string, number> = { ArrowDown: page + 1, ArrowRight: page + 1, ArrowUp: page - 1, ArrowLeft: page - 1, Home: 0, End: PROPERTY_PAGES.length - 1 };
        if (e.key in moves) {
            e.preventDefault();
            select(moves[e.key]);
        }
    };
    const shown = PROPERTY_PAGES[page];
    const status = (tag: string) => state.properties.find(entry => entry.tag === tag) ?? emptyStatus(tag);

    const renderPage = (current: PropertyPage) => {
        if (current.id === 'debug') {
            return (
                <section className="pp-group" aria-labelledby="group-profiles">
                    <h2 id="group-profiles">{t('Launch profiles')}</h2>
                    <ProfilesPage profiles={state.profiles} profilesError={state.profilesError} profilesErrorArgs={state.profilesErrorArgs} launchSettingsPath={state.launchSettingsPath} results={results} post={post} />
                </section>
            );
        }
        return current.groups.map(group => {
            const definitions = PROPERTY_CATALOG.filter(definition => definition.page === current.id && definition.group === group.id);
            if (definitions.length === 0) {
                return null;
            }
            return (
                <section key={group.id} className="pp-group" aria-labelledby={`group-${group.id}`}>
                    <h2 id={`group-${group.id}`}>{t(group.title)}</h2>
                    {group.id === 'events' && (['pre', 'post'] as const).map(event => (
                        <BuildEventField key={event} event={event} status={state.buildEvents[event]} projectPath={state.projectPath}
                            error={results[`buildEvent:${event}`]} errorLine={lines[`buildEvent:${event}`]} post={post} />
                    ))}
                    {definitions.map(definition => (
                        <PropertyField key={definition.tag} definition={definition} status={status(definition.tag)} projectPath={state.projectPath}
                            error={results[definition.tag]} errorLine={lines[definition.tag]} post={post} />
                    ))}
                </section>
            );
        });
    };

    return (
        <>
            <style>{CSS}</style>
            <header className="pp-header">
                <h1>{state.projectName}</h1>
                <div className="pp-meta">
                    <span>{t('Configuration: {0}', state.configuration)}</span>
                    {state.frameworks.length > 1 ? (
                        <>
                            <label htmlFor="framework">{t('Target framework to show')}</label>
                            <div className="pp-select">
                                <Select id="framework" aria-label={t('Target framework to show')} value={state.framework ?? state.frameworks[0]}
                                    options={state.frameworks.map(framework => ({ value: framework, label: framework }))}
                                    onChange={framework => post({ type: 'selectFramework', framework })} />
                            </div>
                        </>
                    ) : state.framework && <span>{t('Target framework: {0}', state.framework)}</span>}
                </div>
            </header>
            {state.projectError && (
                <div className="error" role="alert">{t(state.projectError, ...(state.projectErrorArgs ?? []))}</div>
            )}
            {!state.projectError && state.evaluation === 'outdated' && (
                <div className="pp-evaluation" role="status">{t('The project file has unsaved changes: save it to see the values MSBuild uses.')}</div>
            )}
            {!state.projectError && state.evaluation === 'pending' && (
                <div className="pp-evaluation" role="status">{t('Asking MSBuild for the values that are not set in the project file...')}</div>
            )}
            {!state.projectError && state.evaluation === 'failed' && (
                <div className="pp-evaluation failed" role="status">{t('MSBuild did not answer: values not set in the project file stay read only.')}</div>
            )}
            {!state.projectError && <div className="pp-layout">
                <div className="pp-tabs" role="tablist" aria-orientation="vertical" aria-label={t('Property pages')} onKeyDown={onTabKey}>
                    {PROPERTY_PAGES.map((candidate, index) => (
                        <button key={candidate.id} ref={element => { tabs.current[index] = element; }} type="button" role="tab"
                            id={`tab-${candidate.id}`} aria-controls={`page-${candidate.id}`} aria-selected={index === page} tabIndex={index === page ? 0 : -1}
                            onClick={() => setPage(index)}>
                            {t(candidate.title)}
                        </button>
                    ))}
                </div>
                <div role="tabpanel" id={`page-${shown.id}`} aria-labelledby={`tab-${shown.id}`} tabIndex={0}>
                    {renderPage(shown)}
                </div>
            </div>}
        </>
    );
};
