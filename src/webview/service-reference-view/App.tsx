import React, { useEffect, useRef, useState } from 'react';
import { ServiceReferenceConfigInit, ServiceReferenceConfigMessage, ServiceReferenceConfigRequest } from '../../types/serviceReferenceConfig';
import {
    COLLECTION_TYPES, DICTIONARY_TYPES, isHttpUrl, isValidNamespace, ServiceReferenceSettings,
} from '../../services/serviceReferences/serviceReferenceOptions';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';

export interface ServiceReferenceConfigApi {
    postMessage(message: ServiceReferenceConfigRequest): void;
}

/** A type list with the stored type first when it is not one of Visual Studio's choices */
const typeOptions = (types: readonly string[], current: string) =>
    (types.includes(current) ? types : [current, ...types]).map(type => ({ value: type, label: type }));

const Check: React.FC<{ id: string; label: string; checked: boolean; disabled?: boolean; onChange(checked: boolean): void }> = ({ id, label, checked, disabled, onChange }) => (
    <div className="check">
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
        <label htmlFor={id}>{label}</label>
    </div>
);

const Radio: React.FC<{ id: string; name: string; label: string; checked: boolean; disabled?: boolean; onChange(): void }> = ({ id, name, label, checked, disabled, onChange }) => (
    <div className="check">
        <input id={id} type="radio" name={name} checked={checked} disabled={disabled} onChange={() => onChange()} />
        <label htmlFor={id}>{label}</label>
    </div>
);

/**
 * Visual Studio's Configure WCF Web Service Reference: the address and namespace (Service Endpoint), the data type
 * options and the client options, then Finish regenerates the client with dotnet-svcutil
 */
export const App: React.FC<{ api: ServiceReferenceConfigApi }> = ({ api }) => {
    const [init, setInit] = useState<ServiceReferenceConfigInit>();
    const [settings, setSettings] = useState<ServiceReferenceSettings>();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const submitted = useRef(false);

    useEffect(() => {
        const listener = (event: MessageEvent<ServiceReferenceConfigMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'init':
                    setInit(message.payload);
                    setSettings(message.payload.settings);
                    break;
                case 'browsed':
                    setSettings(current => current && { ...current, address: message.path });
                    break;
                case 'busy':
                    setBusy(message.busy);
                    if (!message.busy) {
                        submitted.current = false;
                    }
                    break;
                case 'error':
                    setError(message.message);
                    submitted.current = false;
                    break;
            }
        };
        window.addEventListener('message', listener);
        api.postMessage({ type: 'ready' });
        return () => window.removeEventListener('message', listener);
    }, [api]);

    if (!init || !settings) {
        return <>{error ? <div className="error" role="alert">{error}</div> : <p>{t('Reading the service reference...')}</p>}</>;
    }

    const set = (change: Partial<ServiceReferenceSettings>) => setSettings({ ...settings, ...change });
    const reuse = settings.typeReuseMode !== 'None';
    const address = settings.address.trim();
    const addressProblem = !address ? t('Enter the address of the service description (WSDL).')
        : /^[a-z][a-z0-9+.-]*:\/\//i.test(address) && !isHttpUrl(address) ? t('Enter an http(s) URL') : undefined;
    const namespaceProblem = isValidNamespace(settings.namespace) ? undefined : t('Not a valid namespace');
    const invalid = !!addressProblem || !!namespaceProblem;

    const finish = () => {
        if (invalid || busy || submitted.current) {
            return;
        }
        submitted.current = true;
        setError(undefined);
        api.postMessage({ type: 'save', settings });
    };
    const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { finish(); } };

    const toggleReference = (identity: string, on: boolean) => set({
        references: on ? [...settings.references, identity] : settings.references.filter(r => r !== identity),
    });

    return (
        <>
            <h1>{t('Configure Service Reference: {0}', init.name)}</h1>

            <h2>{t('Service Endpoint')}</h2>
            <div className="field">
                <label htmlFor="address">{t('Address')}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                    <input id="address" type="text" style={{ flex: 1 }} value={settings.address} autoFocus
                        placeholder="https://example.com/Service.svc?wsdl" onChange={e => set({ address: e.target.value })} onKeyDown={onEnter} />
                    <button className="action" onClick={() => api.postMessage({ type: 'browse' })}>{t('Browse...')}</button>
                </div>
                {addressProblem
                    ? <div className="problem">{addressProblem}</div>
                    : <div className="hint">{t('A URL of the service or its WSDL, or a WSDL file (copied into the reference\'s folder).')}</div>}
            </div>
            <div className="field">
                <label htmlFor="namespace">{t('Namespace')}</label>
                <input id="namespace" type="text" value={settings.namespace} onChange={e => set({ namespace: e.target.value })} onKeyDown={onEnter} />
                {namespaceProblem && <div className="problem">{namespaceProblem}</div>}
            </div>

            <h2>{t('Data Type Options')}</h2>
            <Check id="message-contract" label={t('Always generate message contracts')} checked={settings.messageContract} onChange={on => set({ messageContract: on })} />
            <div className="field">
                <label htmlFor="collection-type">{t('Collection type')}</label>
                <Select id="collection-type" value={settings.collectionType} onChange={value => set({ collectionType: value })}
                    options={typeOptions(COLLECTION_TYPES, settings.collectionType)} />
            </div>
            <div className="field">
                <label htmlFor="dictionary-type">{t('Dictionary collection type')}</label>
                <Select id="dictionary-type" value={settings.dictionaryType} onChange={value => set({ dictionaryType: value })}
                    options={typeOptions(DICTIONARY_TYPES, settings.dictionaryType)} />
            </div>
            <Check id="reuse" label={t('Reuse types in referenced assemblies')} checked={reuse}
                onChange={on => set({ typeReuseMode: on ? (settings.references.length > 0 ? 'Specified' : 'All') : 'None' })} />
            <div style={{ marginLeft: 24 }}>
                <Radio id="reuse-all" name="reuse-mode" label={t('Reuse types in all referenced assemblies')} disabled={!reuse}
                    checked={settings.typeReuseMode === 'All'} onChange={() => set({ typeReuseMode: 'All' })} />
                <Radio id="reuse-specified" name="reuse-mode" label={t('Reuse types in specified referenced assemblies:')} disabled={!reuse}
                    checked={settings.typeReuseMode === 'Specified'} onChange={() => set({ typeReuseMode: 'Specified' })} />
                {init.reusable.length === 0
                    ? <div className="note" style={{ marginLeft: 24 }}>{t('The project references no packages or projects.')}</div>
                    : (
                        <ul className="names" aria-label={t('Referenced assemblies')} style={{ marginLeft: 24, maxHeight: '30vh', overflowY: 'auto' }}>
                            {init.reusable.map((r, i) => (
                                <li key={r.identity} title={r.identity}>
                                    <input id={`reference-${i}`} type="checkbox" disabled={settings.typeReuseMode !== 'Specified'}
                                        checked={settings.typeReuseMode === 'All' || (settings.typeReuseMode === 'Specified' && settings.references.includes(r.identity))}
                                        onChange={e => toggleReference(r.identity, e.target.checked)} />
                                    <label htmlFor={`reference-${i}`}>{r.label}</label>
                                </li>
                            ))}
                        </ul>
                    )}
            </div>

            <h2>{t('Client Options')}</h2>
            <div className="field">
                <label htmlFor="access">{t('Access level for generated classes')}</label>
                <Select id="access" value={settings.internalAccess ? 'internal' : 'public'} onChange={value => set({ internalAccess: value === 'internal' })}
                    options={[{ value: 'public', label: 'Public' }, { value: 'internal', label: 'Internal' }]} />
            </div>
            <Check id="sync" label={t('Generate Synchronous Operations')} checked={settings.sync} onChange={on => set({ sync: on })} />

            {error && <div className="error" role="alert">{error}</div>}
            <div className="buttons">
                <button className="action" disabled={busy} onClick={() => api.postMessage({ type: 'cancel' })}>{t('Cancel')}</button>
                <button className="action primary" disabled={invalid || busy} onClick={finish}>{busy ? t('Updating...') : t('Finish')}</button>
            </div>
        </>
    );
};
