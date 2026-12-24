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
import { CSS } from '../shared/propertiesStyles';

export interface ProjectPropertiesApi {
    postMessage(message: ProjectPropertiesRequest): void;
}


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
