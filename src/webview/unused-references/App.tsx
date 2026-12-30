import React, { useEffect, useState } from 'react';
import { UnusedReferenceAction, UnusedReferencesMessage, UnusedReferencesRequest, UnusedReferencesState } from '../../types/unusedReferences';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { useHostMessages } from '../shared/useHostMessages';

export interface UnusedReferencesApi {
    postMessage(message: UnusedReferencesRequest): void;
}

/**
 * Visual Studio's Remove Unused References dialog: the references the project's code does not use, each with its type and an Action
 * (Remove, or Keep), and Apply. References the build may need start with Keep and say why.
 */
export const App: React.FC<{ api: UnusedReferencesApi }> = ({ api }) => {
    const [state, setState] = useState<UnusedReferencesState>();
    const [actions, setActions] = useState<Record<string, UnusedReferenceAction>>({});
    const [error, setError] = useState<string>();
    const [pending, setPending] = useState(false);

    useHostMessages<UnusedReferencesMessage>({
        state: message => {
            setState(message.state);
            setActions(Object.fromEntries(message.state.rows.map(row => [row.id, row.action])));
            setPending(false);
        },
        error: message => {
            setError(message.message);
            setPending(false);
        },
    });
    useEffect(() => {
        api.postMessage({ type: 'ready' });
    }, [api]);

    const title = t('Remove Unused References');
    if (!state) {
        return <h1>{title}</h1>;
    }
    const remove = state.rows.filter(row => actions[row.id] === 'remove').map(row => row.id);
    const options = [{ value: 'remove', label: t('Remove') }, { value: 'keep', label: t('Keep') }];

    return (
        <>
            <h1>{title}</h1>
            {error && <div className="error" role="alert">{error}</div>}
            <p className="note">{t('These references of {0} are not used by its code. Choose Keep for the ones it needs all the same (loaded by name at run time, or used by the build).', state.projectName)}</p>
            <table className="grid" aria-label={t('Unused references')}>
                <thead>
                    <tr><th>{t('Reference')}</th><th>{t('Type')}</th><th style={{ width: 140 }}>{t('Action')}</th><th>{t('Note')}</th></tr>
                </thead>
                <tbody>
                    {state.rows.map(row => (
                        <tr key={row.id} data-reference={row.name}>
                            <td>{row.name}</td>
                            <td>{row.kind === 'package' ? t('Package') : t('Project')}</td>
                            <td><Select aria-label={t('{0} action', row.name)} value={actions[row.id] ?? row.action} options={options}
                                onChange={value => setActions({ ...actions, [row.id]: value as UnusedReferenceAction })} /></td>
                            <td className="note">{row.reason ?? ''}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <div className="buttons">
                <button className="action primary" disabled={pending}
                    onClick={() => { setPending(true); api.postMessage({ type: 'apply', remove }); }}>{t('Apply')}</button>
                <button className="action" disabled={pending} onClick={() => api.postMessage({ type: 'cancel' })}>{t('Cancel')}</button>
            </div>
        </>
    );
};
