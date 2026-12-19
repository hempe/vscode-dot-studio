import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DbProvider, ScaffoldCategory, ScaffoldInit, ScaffoldRequest, ScaffolderInfo, ScaffoldWizardMessage, ScaffoldWizardRequest } from '../../types/scaffolding';
import { NameProblem, PROVIDER_NAMES, defaultName, nameProblem } from '../../services/scaffolding/scaffolders';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';

export interface ScaffoldApi {
    postMessage(message: ScaffoldWizardRequest): void;
}

const NEW_CONTEXT = '\u0000new';

const problemText = (problem: NameProblem) => problem === 'empty' ? t('Enter a name.')
    : problem === 'identifier' ? t('The name must be a valid C# identifier (letters, digits and _, not starting with a digit).')
        : t("A controller's name must end with 'Controller'.");

/** `Product (Shop.Web)`: the name, then its namespace */
const typeLabel = (fullName: string, name: string) => {
    const namespace = fullName.slice(0, Math.max(0, fullName.length - name.length - 1));
    return namespace ? `${name} (${namespace})` : name;
};

const Check: React.FC<{ id: string; label: string; checked: boolean; disabled?: boolean; onChange(checked: boolean): void }> = ({ id, label, checked, disabled, onChange }) => (
    <div className="check">
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
        <label htmlFor={id}>{label}</label>
    </div>
);

/** Visual Studio's Add New Scaffolded Item: the scaffolders by category, then the dialog of the chosen one */
export const App: React.FC<{ api: ScaffoldApi }> = ({ api }) => {
    const [init, setInit] = useState<ScaffoldInit>();
    const [category, setCategory] = useState<ScaffoldCategory | ''>('');
    const [selected, setSelected] = useState<ScaffolderInfo>();
    const [page, setPage] = useState<'choose' | 'configure'>('choose');
    const [name, setName] = useState('');
    const [nameEdited, setNameEdited] = useState(false);
    const [model, setModel] = useState('');
    const [context, setContext] = useState('');
    const [newContextName, setNewContextName] = useState('');
    const [provider, setProvider] = useState<DbProvider>('sqlserver');
    const [generateViews, setGenerateViews] = useState(true);
    const [referenceScripts, setReferenceScripts] = useState(true);
    const [useLayout, setUseLayout] = useState(true);
    const [layout, setLayout] = useState('');
    const [overrideAll, setOverrideAll] = useState(false);
    const [files, setFiles] = useState<string[]>([]);
    const [userClass, setUserClass] = useState('');
    const [overwrite, setOverwrite] = useState(false);
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const submitted = useRef(false);

    useEffect(() => {
        const listener = (event: MessageEvent<ScaffoldWizardMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'init':
                    setInit(message.payload);
                    setProvider(message.payload.provider);
                    setNewContextName(message.payload.newDbContextName);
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

    const categories = useMemo(() => [...new Set((init?.scaffolders ?? []).map(s => s.category))], [init]);
    const visible = (init?.scaffolders ?? []).filter(s => !category || s.category === category);

    if (!init) {
        return <>{error ? <div className="error" role="alert">{error}</div> : <p>{t('Reading the project...')}</p>}</>;
    }

    const cancel = <button className="action" onClick={() => api.postMessage({ type: 'cancel' })}>{t('Cancel')}</button>;
    const errorBox = error && <div className="error" role="alert">{error}</div>;

    const configure = (scaffolder: ScaffolderInfo) => {
        const firstModel = init.models[0]?.fullName ?? '';
        setSelected(scaffolder);
        setModel(firstModel);
        // Identity needs an IdentityDbContext: a new one unless you pick yours
        setContext(scaffolder.id === 'identity' ? NEW_CONTEXT : init.dbContexts[0]?.fullName ?? NEW_CONTEXT);
        setProvider(init.provider);
        setName(defaultName(scaffolder.id, firstModel));
        setNameEdited(false);
        setError(undefined);
        setPage('configure');
    };

    if (page === 'choose' || !selected) {
        return (
            <>
                <h1>{t('Add New Scaffolded Item')}</h1>
                <div className="layout">
                    <div role="tablist" aria-label={t('Categories')} aria-orientation="vertical" style={{ flex: '0 0 160px' }}>
                        {(['', ...categories] as (ScaffoldCategory | '')[]).map(c => (
                            <button key={c || 'all'} role="tab" className="template" aria-selected={category === c} onClick={() => setCategory(c)}>{c || t('All')}</button>
                        ))}
                    </div>
                    <div className="templates" role="listbox" aria-label={t('Scaffolders')}>
                        {visible.map(s => (
                            <button key={s.id} role="option" className="template" aria-selected={s.id === selected?.id}
                                onClick={() => setSelected(s)} onDoubleClick={() => configure(s)}>{t(s.name)}</button>
                        ))}
                    </div>
                    <div className="details">
                        {selected ? (
                            <>
                                <h2>{t(selected.name)}</h2>
                                <div className="description">{t(selected.description)}</div>
                            </>
                        ) : <div className="description">{t('Select a scaffolder to see what it creates.')}</div>}
                    </div>
                </div>
                {errorBox}
                <div className="buttons">
                    {cancel}
                    <button className="action primary" disabled={!selected} onClick={() => selected && configure(selected)}>{t('Add')}</button>
                </div>
            </>
        );
    }

    const isNewContext = context === NEW_CONTEXT;
    const problem = selected.needsName ? nameProblem(selected.id, name) : undefined;
    const isIdentity = selected.id === 'identity';
    const missing = !!problem
        || (selected.usesEntityFramework && !isIdentity && !model)
        || (selected.usesEntityFramework && !(isNewContext ? newContextName.trim() : context))
        || (isIdentity && !overrideAll && files.length === 0);
    const isController = /Controller/.test(selected.id);

    const add = () => {
        if (missing || busy || submitted.current) {
            return;
        }
        submitted.current = true;
        setError(undefined);
        const request: ScaffoldRequest = {
            scaffolder: selected.id,
            ...(selected.needsName ? { name: name.trim() } : {}),
            ...(selected.usesEntityFramework ? {
                ...(isIdentity ? {} : { model }),
                dbContext: isNewContext ? newContextName.trim() : context,
                newDbContext: isNewContext,
                provider,
            } : {}),
            ...(selected.viewOptions !== 'none' ? { generateViews: selected.viewOptions === 'pages' || generateViews, referenceScripts, useLayout, layout: layout.trim() } : {}),
            ...(isIdentity ? { layout: layout.trim(), identityFiles: overrideAll ? [] : files, userClass: userClass.trim(), overwrite } : {}),
        };
        api.postMessage({ type: 'create', request: selected.viewOptions === 'controller' ? { ...request, identityFiles: [], userClass: '', overwrite: false } : request });
    };

    const nameField = selected.needsName && (
        <div className="field">
            <label htmlFor="name">{isController ? t('Controller name') : t('Razor Page name')}</label>
            <input id="name" type="text" value={name} onChange={e => { setName(e.target.value); setNameEdited(true); }}
                onKeyDown={e => { if (e.key === 'Enter') { add(); } }} autoFocus />
            {problem && <div className="problem">{problemText(problem)}</div>}
        </div>
    );

    const contextField = selected.usesEntityFramework && (
        <>
            <div className="field">
                <label htmlFor="context">{t('DbContext class')}</label>
                <Select id="context" value={context} onChange={setContext}
                    options={[...init.dbContexts.map(c => ({ value: c.fullName, label: typeLabel(c.fullName, c.name) })), { value: NEW_CONTEXT, label: t('New DbContext...') }]} />
            </div>
            {isNewContext && (
                <div className="field">
                    <label htmlFor="new-context">{t('New DbContext name')}</label>
                    <input id="new-context" type="text" value={newContextName} onChange={e => setNewContextName(e.target.value)} />
                    <div className="hint">{t('The generator writes the class, registers it in Program.cs and adds a connection string to appsettings.json.')}</div>
                </div>
            )}
            <div className="field">
                <label htmlFor="provider">{t('Database provider')}</label>
                <Select id="provider" value={provider} onChange={value => setProvider(value as DbProvider)} disabled={!isNewContext}
                    options={(Object.keys(PROVIDER_NAMES) as DbProvider[]).map(p => ({ value: p, label: PROVIDER_NAMES[p] }))} />
                {!isNewContext && <div className="hint">{t('The provider the project uses; a new DbContext can have another.')}</div>}
            </div>
        </>
    );

    const layoutField = (enabled: boolean) => (
        <div className="field">
            <label htmlFor="layout">{t('Layout page')}</label>
            <input id="layout" type="text" value={layout} disabled={!enabled} placeholder="~/Views/Shared/_Layout.cshtml" onChange={e => setLayout(e.target.value)} />
            <div className="hint">{t('Leave empty if it is set in a Razor _viewstart file')}</div>
        </div>
    );

    const viewsEnabled = selected.viewOptions === 'pages' || generateViews;

    return (
        <>
            <h1>{t('Add {0}', t(selected.name))}</h1>
            {selected.usesEntityFramework && !isIdentity && (
                <div className="field">
                    <label htmlFor="model">{t('Model class')}</label>
                    <Select id="model" value={model} onChange={value => { setModel(value); if (!nameEdited) { setName(defaultName(selected.id, value)); } }}
                        options={init.models.map(m => ({ value: m.fullName, label: typeLabel(m.fullName, m.name) }))} />
                    {init.models.length === 0 && <div className="problem">{t('The project has no classes to scaffold: add a model class first.')}</div>}
                </div>
            )}
            {contextField}
            {selected.viewOptions !== 'none' && (
                <>
                    <h2>{t('Views')}</h2>
                    {selected.viewOptions === 'controller' && <Check id="views" label={t('Generate views')} checked={generateViews} onChange={setGenerateViews} />}
                    <Check id="scripts" label={t('Reference script libraries')} checked={referenceScripts} disabled={!viewsEnabled} onChange={setReferenceScripts} />
                    <Check id="use-layout" label={t('Use a layout page')} checked={useLayout} disabled={!viewsEnabled} onChange={setUseLayout} />
                    {layoutField(viewsEnabled && useLayout)}
                </>
            )}
            {isIdentity && (
                <>
                    {layoutField(true)}
                    <Check id="override-all" label={t('Override all files')} checked={overrideAll} onChange={setOverrideAll} />
                    {!overrideAll && (
                        <>
                            <div className="hint">{t('Choose files to override')}</div>
                            <ul className="names" style={{ columns: 2, maxHeight: '30vh', overflowY: 'auto' }}>
                                {init.identityFiles.map(file => (
                                    <li key={file}>
                                        <input id={`file-${file}`} type="checkbox" checked={files.includes(file)}
                                            onChange={e => setFiles(list => e.target.checked ? [...list, file] : list.filter(f => f !== file))} />
                                        <label htmlFor={`file-${file}`}>{file}</label>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    <div className="field">
                        <label htmlFor="user-class">{t('User class')}</label>
                        <input id="user-class" type="text" value={userClass} placeholder="IdentityUser" onChange={e => setUserClass(e.target.value)} />
                        <div className="hint">{t('Leave empty to use IdentityUser')}</div>
                    </div>
                    <Check id="overwrite" label={t('Overwrite existing files')} checked={overwrite} onChange={setOverwrite} />
                </>
            )}
            {nameField}
            {errorBox}
            <div className="buttons">
                <button className="action" disabled={busy} onClick={() => { setPage('choose'); setError(undefined); }}>{t('Back')}</button>
                {cancel}
                <button className="action primary" disabled={missing || busy} onClick={add}>{busy ? t('Adding...') : t('Add')}</button>
            </div>
        </>
    );
};
