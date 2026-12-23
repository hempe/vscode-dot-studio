import React, { useEffect, useRef, useState } from 'react';
import {
    isHttpUrl, isValidClassName, OpenApiFormInit, OpenApiFormMessage, OpenApiFormRequest, OpenApiSettings, OpenApiSource,
} from '../../types/openApiReference';
import { isValidNamespace } from '../../types/serviceReferenceOptions';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';

export interface OpenApiFormApi {
    postMessage(message: OpenApiFormRequest): void;
}

const Radio: React.FC<{ id: string; label: string; checked: boolean; disabled?: boolean; onChange(): void }> = ({ id, label, checked, disabled, onChange }) => (
    <div className="check">
        <input id={id} type="radio" name="source-kind" checked={checked} disabled={disabled} onChange={() => onChange()} />
        <label htmlFor={id}>{label}</label>
    </div>
);

/**
 * Visual Studio's Add new OpenAPI service reference dialog (and its Edit): the document (a URL or a file), the namespace
 * and class name of the generated code, the code generation language and NSwag's additional options
 */
export const App: React.FC<{ api: OpenApiFormApi }> = ({ api }) => {
    const [init, setInit] = useState<OpenApiFormInit>();
    const [source, setSource] = useState<OpenApiSource>({ kind: 'url', value: '' });
    const [settings, setSettings] = useState<OpenApiSettings>();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const submitted = useRef(false);

    useEffect(() => {
        const listener = (event: MessageEvent<OpenApiFormMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'init':
                    setInit(message.payload);
                    setSource(message.payload.source);
                    setSettings(message.payload.settings);
                    break;
                case 'browsed':
                    setSource({ kind: 'file', value: message.path });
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
        return <>{error ? <div className="error" role="alert">{error}</div> : <p>{t('Reading the OpenAPI reference...')}</p>}</>;
    }

    const configure = init.mode === 'configure';
    const set = (change: Partial<OpenApiSettings>) => setSettings({ ...settings, ...change });
    const value = source.value.trim();
    const sourceProblem = configure ? undefined
        : !value ? (source.kind === 'url' ? t('Enter the address of the OpenAPI document.') : t('Choose the OpenAPI document.'))
        : source.kind === 'url' && !isHttpUrl(value) ? t('Enter an http(s) URL') : undefined;
    const namespaceProblem = settings.namespace.trim() && !isValidNamespace(settings.namespace) ? t('Not a valid namespace') : undefined;
    const classProblem = isValidClassName(settings.className) ? undefined : t('Not a valid class name');
    const invalid = !!sourceProblem || !!namespaceProblem || !!classProblem;
    // An empty field is not wrong yet: only its hint shows
    const shownSourceProblem = value ? sourceProblem : undefined;

    const finish = () => {
        if (invalid || busy || submitted.current) {
            return;
        }
        submitted.current = true;
        setError(undefined);
        api.postMessage({ type: 'save', source: { kind: source.kind, value }, settings });
    };
    const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { finish(); } };

    return (
        <>
            <h1>{configure ? t('Configure OpenAPI Reference: {0}', init.documentName ?? '') : t('Add OpenAPI Reference: {0}', init.projectName)}</h1>

            <h2>{t('OpenAPI document')}</h2>
            {!configure && (
                <div style={{ display: 'flex', gap: 16 }}>
                    <Radio id="kind-url" label={t('From a URL')} checked={source.kind === 'url'} onChange={() => setSource({ kind: 'url', value: '' })} />
                    <Radio id="kind-file" label={t('From a file')} checked={source.kind === 'file'} onChange={() => setSource({ kind: 'file', value: '' })} />
                </div>
            )}
            <div className="field">
                <label htmlFor="source">{source.kind === 'url' ? t('URL') : t('File path')}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                    <input id="source" type="text" style={{ flex: 1 }} value={source.value} readOnly={configure} autoFocus={!configure}
                        placeholder={source.kind === 'url' ? 'https://localhost:5001/swagger/v1/swagger.json' : ''}
                        onChange={e => setSource({ ...source, value: e.target.value })} onKeyDown={onEnter} />
                    {!configure && source.kind === 'file' && <button className="action" onClick={() => api.postMessage({ type: 'browse' })}>{t('Browse...')}</button>}
                </div>
                {shownSourceProblem
                    ? <div className="problem">{shownSourceProblem}</div>
                    : <div className="hint">{configure
                        ? (source.kind === 'url' ? t('Update OpenAPI Reference downloads it again from here.') : t('Added from a file: Update has nothing to download from.'))
                        : source.kind === 'url' ? t('Downloaded into the OpenAPIs folder of the project.') : t('A file outside the project is linked into the OpenAPIs folder.')}</div>}
            </div>

            <h2>{t('Code generation')}</h2>
            <div className="field">
                <label htmlFor="namespace">{t('Namespace for the generated code')}</label>
                <input id="namespace" type="text" value={settings.namespace} onChange={e => set({ namespace: e.target.value })} onKeyDown={onEnter} />
                {namespaceProblem ? <div className="problem">{namespaceProblem}</div> : <div className="hint">{t('Empty: the root namespace of the project.')}</div>}
            </div>
            <div className="field">
                <label htmlFor="class-name">{t('Class name for the generated code')}</label>
                <input id="class-name" type="text" value={settings.className} placeholder={t('<file name>Client')}
                    onChange={e => set({ className: e.target.value })} onKeyDown={onEnter} />
                {classProblem ? <div className="problem">{classProblem}</div> : <div className="hint">{t('{controller}Client makes one client class per tag of the document.')}</div>}
            </div>
            <div className="field">
                <label htmlFor="language">{t('Code generation language')}</label>
                <Select id="language" value={settings.codeGenerator} onChange={codeGenerator => set({ codeGenerator })}
                    options={[
                        { value: 'NSwagCSharp', label: 'C#' },
                        { value: 'NSwagTypeScript', label: 'TypeScript' },
                        ...(['NSwagCSharp', 'NSwagTypeScript'].includes(settings.codeGenerator) ? [] : [{ value: settings.codeGenerator, label: settings.codeGenerator }]),
                    ]} />
            </div>
            <div className="field">
                <label htmlFor="options">{t('Additional options for code generation')}</label>
                <input id="options" type="text" value={settings.options} placeholder="/GenerateClientInterfaces:true /JsonLibrary:SystemTextJson"
                    onChange={e => set({ options: e.target.value })} onKeyDown={onEnter} />
                <div className="hint">{t("NSwag's options, such as /GenerateClientInterfaces:true or /JsonLibrary:SystemTextJson (then Newtonsoft.Json is not needed).")}</div>
            </div>

            {error && <div className="error" role="alert">{error}</div>}
            <div className="buttons">
                <button className="action" disabled={busy} onClick={() => api.postMessage({ type: 'cancel' })}>{t('Cancel')}</button>
                <button className="action primary" disabled={invalid || busy} onClick={finish}>
                    {busy ? (configure ? t('Updating...') : t('Adding...')) : t('Finish')}
                </button>
            </div>
        </>
    );
};
