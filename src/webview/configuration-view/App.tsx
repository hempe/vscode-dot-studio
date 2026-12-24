import React, { useEffect, useState } from 'react';
import { ConfigurationManagerMessage, ConfigurationManagerRequest, ConfigurationManagerState } from '../../types/configurationManager';
import { Select } from '../shared/Select';
import { ConfigurationList } from './ConfigurationList';
import { ProjectGrid } from './ProjectGrid';
import { t } from '../shared/i18n';
import { useHostMessages } from '../shared/useHostMessages';

export interface ConfigurationManagerApi {
    postMessage(message: ConfigurationManagerRequest): void;
}

/** Visual Studio's Configuration Manager: active configuration and platform, their lists, and the per-project mapping */
export const App: React.FC<{ api: ConfigurationManagerApi }> = ({ api }) => {
    const [state, setState] = useState<ConfigurationManagerState>();
    const [error, setError] = useState<string>();
    const [editing, setEditing] = useState({ configurations: false, platforms: false });

    useHostMessages<ConfigurationManagerMessage>({
        state: message => {
            setState(message.state);
            setError(undefined);
        },
        error: message => setError(message.message),
    });
    useEffect(() => {
<<<<<<< HEAD
=======
        const onMessage = (event: MessageEvent<ConfigurationManagerMessage>) => {
            const message = event.data;
            switch (message.type) {
                // A state does not clear the error: the solution also sends one when a project file was evaluated again,
                // which can come right after a refusal (the message is gone before anyone reads it)
                case 'state':
                    setState(message.state);
                    break;
                case 'error':
                    setError(message.message);
                    break;
            }
        };
        window.addEventListener('message', onMessage);
>>>>>>> origin/1.8
        api.postMessage({ type: 'ready' });
    }, [api]);

    if (!state) {
        return <h1>{t('Configuration Manager')}</h1>;
    }
    // The message stays until Dismiss or the next change, like Visual Studio's message box
    const post = (request: ConfigurationManagerRequest) => {
        setError(undefined);
        api.postMessage(request);
    };
    const toggle = (key: 'configurations' | 'platforms') => setEditing(current => ({ ...current, [key]: !current[key] }));
    const setActive = (configuration: string, platform: string) => post({ type: 'setActive', configuration, platform });

    return (
        <>
            <h1>{t('Configuration Manager')}</h1>
            {error && (
                <div className="error" role="alert">
                    {error} <button className="action" onClick={() => setError(undefined)}>{t('Dismiss')}</button>
                </div>
            )}
            <div className="field">
                <label htmlFor="active-configuration">{t('Active solution configuration')}</label>
                <Select id="active-configuration" aria-label={t('Active solution configuration')} value={state.activeConfiguration}
                    options={state.configurations.map(name => ({ value: name, label: name }))}
                    onChange={configuration => setActive(configuration, state.activePlatform)} />
            </div>
            {state.platforms.length > 1 && (
                <div className="field">
                    <label htmlFor="active-platform">{t('Active solution platform')}</label>
                    <Select id="active-platform" aria-label={t('Active solution platform')} value={state.activePlatform}
                        options={state.platforms.map(name => ({ value: name, label: name }))}
                        onChange={platform => setActive(state.activeConfiguration, platform)} />
                </div>
            )}
            <div className="toolbar">
                <button className="action" aria-expanded={editing.configurations} onClick={() => toggle('configurations')}>{t('Edit Configurations...')}</button>
                <button className="action" aria-expanded={editing.platforms} onClick={() => toggle('platforms')}>{t('Edit Platforms...')}</button>
            </div>
            {editing.configurations && <ConfigurationList kind="configuration" names={state.configurations} active={state.activeConfiguration} post={post} />}
            {editing.platforms && <ConfigurationList kind="platform" names={state.platforms} active={state.activePlatform} post={post} />}
            <h2>{t('Project contexts')}</h2>
            <ProjectGrid state={state} post={post} />
        </>
    );
};
