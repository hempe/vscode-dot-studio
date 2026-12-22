import React, { useEffect, useRef, useState } from 'react';
import { ReverseEngineerInit, ReverseEngineerMessage, ReverseEngineerRequest } from '../../types/reverseEngineer';
import {
    DbObject, DbObjectType, EF_PROVIDERS, EF_PROVIDER_NAMES, EfProvider, GenerateWhat, OptionsProblem, ReverseEngineerOptions, optionsProblems,
} from '../../services/entityFramework/efptConfig';
import { Select } from '../shared/Select';
import { ButtonBar } from '../shared/Wizard';
import { t } from '../shared/i18n';

export interface ReverseEngineerApi {
    postMessage(message: ReverseEngineerRequest): void;
}

const key = (o: DbObject) => `${o.type}:${o.name}`;

const GROUPS: readonly { type: DbObjectType; label: () => string }[] = [
    { type: 'table', label: () => t('Tables') },
    { type: 'view', label: () => t('Views') },
    { type: 'procedure', label: () => t('Stored Procedures') },
    { type: 'function', label: () => t('Functions') },
];

const problemText = (problem: OptionsProblem) => problem === 'identifier' ? t('The name must be a valid C# identifier (letters, digits and _, not starting with a digit).')
    : problem === 'namespace' ? t('Enter a namespace: names separated by dots.')
        : t('Enter a folder inside the project.');

/** The namespace efcpt gives when none is set: the project's and the folder's names */
const folderNamespace = (root: string, folder: string) => [root, ...folder.split(/[\\/]/).filter(Boolean)].join('.');

const Check: React.FC<{ id: string; label: string; checked: boolean; onChange(checked: boolean): void; hint?: string }> = ({ id, label, checked, onChange, hint }) => (
    <div className="check">
        <input id={id} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
        <label htmlFor={id}>{label}{hint && <div className="hint">{hint}</div>}</label>
    </div>
);

/** Entity Framework > Reverse Engineer...: EF Core Power Tools' wizard (connection, database objects, options) */
export const App: React.FC<{ api: ReverseEngineerApi }> = ({ api }) => {
    const [init, setInit] = useState<ReverseEngineerInit>();
    const [page, setPage] = useState<'connection' | 'objects' | 'options'>('connection');
    const [provider, setProvider] = useState<EfProvider>('sqlserver');
    const [connectionString, setConnectionString] = useState('');
    const [objects, setObjects] = useState<readonly DbObject[]>([]);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [filter, setFilter] = useState('');
    const [options, setOptions] = useState<ReverseEngineerOptions>();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const submitted = useRef(false);
    const initRef = useRef<ReverseEngineerInit | undefined>(undefined);

    useEffect(() => {
        const listener = (event: MessageEvent<ReverseEngineerMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'init':
                    initRef.current = message.payload;
                    setInit(message.payload);
                    setProvider(message.payload.provider);
                    setConnectionString(message.payload.connectionString);
                    setOptions(message.payload.options);
                    break;
                case 'browsed':
                    setConnectionString(message.connectionString);
                    break;
                case 'objects': {
                    // The objects the configuration selects; a new one: all tables and views (procedures and functions are picked by hand)
                    const fromFile = new Set((initRef.current?.selection ?? []).map(key));
                    const found = message.objects;
                    setObjects(found);
                    setSelected(new Set(found.filter(o => fromFile.size > 0 ? fromFile.has(key(o)) : o.type === 'table' || o.type === 'view').map(key)));
                    setOptions(current => current && !current.contextName ? { ...current, contextName: message.contextName } : current);
                    setFilter('');
                    setError(undefined);
                    setPage('objects');
                    break;
                }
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

    if (!init || !options) {
        return <>{error ? <div className="error" role="alert">{error}</div> : <p>{t('Reading the project...')}</p>}</>;
    }

    const cancel = <button className="action" onClick={() => api.postMessage({ type: 'cancel' })}>{t('Cancel')}</button>;
    const errorBox = error && <div className="error" role="alert">{error}</div>;
    const back = (to: typeof page) => <button className="action" disabled={busy} onClick={() => { setPage(to); setError(undefined); }}>{t('Back')}</button>;

    if (page === 'connection') {
        const connect = () => {
            if (!connectionString.trim() || busy || submitted.current) {
                return;
            }
            submitted.current = true;
            setError(undefined);
            api.postMessage({ type: 'connect', provider, connectionString });
        };
        return (
            <>
                <h1>{t('Reverse Engineer')}</h1>
                <p className="note">{init.existing
                    ? t('Generates the DbContext and entity classes of {0} from a database, with the choices in {1} (EF Core Power Tools).', init.projectName, init.configFile)
                    : t('Generates a DbContext and entity classes into {0} from a database, as EF Core Power Tools does; the choices are saved in {1}.', init.projectName, init.configFile)}</p>
                <div className="field">
                    <label htmlFor="provider">{t('Database provider')}</label>
                    <Select id="provider" value={provider} onChange={value => setProvider(value as EfProvider)}
                        options={EF_PROVIDERS.map(p => ({ value: p, label: EF_PROVIDER_NAMES[p] }))} />
                </div>
                <div className="field">
                    <label htmlFor="connection">{t('Connection string')}</label>
                    <div style={{ display: 'flex', gap: 8 }}>
                        <input id="connection" type="text" style={{ flex: 1 }} value={connectionString} autoFocus spellCheck={false}
                            placeholder={provider === 'sqlite' ? 'Data Source=shop.db' : provider === 'postgres' ? 'Host=localhost;Database=shop;Username=postgres;Password=...' : 'Server=localhost;Database=Shop;Trusted_Connection=True;TrustServerCertificate=True'}
                            onChange={e => setConnectionString(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { connect(); } }} />
                        {provider === 'sqlite' && <button className="action" disabled={busy} onClick={() => api.postMessage({ type: 'browse' })}>{t('Browse...')}</button>}
                    </div>
                    <div className="hint">{t('Kept on this machine for Refresh from Database, not in {0} (a connection string can hold a password).', init.configFile)}</div>
                </div>
                {errorBox}
                <ButtonBar>
                    {cancel}
                    <button className="action primary" disabled={!connectionString.trim() || busy} onClick={connect}>{busy ? t('Connecting...') : t('Next')}</button>
                </ButtonBar>
            </>
        );
    }

    if (page === 'objects') {
        const term = filter.trim().toLowerCase();
        const visible = objects.filter(o => !term || o.name.toLowerCase().includes(term));
        const allVisible = visible.length > 0 && visible.every(o => selected.has(key(o)));
        const toggle = (list: readonly DbObject[], on: boolean) => setSelected(current => {
            const next = new Set(current);
            list.forEach(o => on ? next.add(key(o)) : next.delete(key(o)));
            return next;
        });
        return (
            <>
                <h1>{t('Choose Database Objects')}</h1>
                <input id="object-filter" className="checklist-filter" type="text" aria-label={t('Filter objects')} placeholder={t('Filter objects')}
                    value={filter} onChange={e => setFilter(e.target.value)} autoFocus />
                <div className="check">
                    <input id="select-all" type="checkbox" checked={allVisible} disabled={visible.length === 0} onChange={e => toggle(visible, e.target.checked)} />
                    <label htmlFor="select-all">{t('Select all')}</label>
                </div>
                <ul className="checklist" aria-label={t('Database objects')} style={{ height: '45vh' }}>
                    {objects.length === 0 && <li className="empty">{t('The database has no tables, views, stored procedures or functions.')}</li>}
                    {objects.length > 0 && visible.length === 0 && <li className="empty">{t('No objects match.')}</li>}
                    {GROUPS.map(group => {
                        const items = visible.filter(o => o.type === group.type);
                        return items.length === 0 ? null : (
                            <React.Fragment key={group.type}>
                                <li className="group" role="presentation">{group.label()}</li>
                                {items.map(o => (
                                    <li key={key(o)}>
                                        <label>
                                            <input type="checkbox" checked={selected.has(key(o))} onChange={e => toggle([o], e.target.checked)} />
                                            {o.name}
                                        </label>
                                    </li>
                                ))}
                            </React.Fragment>
                        );
                    })}
                </ul>
                <div className="status">{t('{0} of {1} selected', selected.size, objects.length)}</div>
                {errorBox}
                <ButtonBar>
                    {back('connection')}
                    {cancel}
                    <button className="action primary" disabled={selected.size === 0} onClick={() => { setError(undefined); setPage('options'); }}>{t('Next')}</button>
                </ButtonBar>
            </>
        );
    }

    const problems = optionsProblems(options);
    const set = <K extends keyof ReverseEngineerOptions>(field: K, value: ReverseEngineerOptions[K]) => setOptions({ ...options, [field]: value });
    const text = (field: 'contextName' | 'rootNamespace' | 'entitiesPath' | 'contextPath' | 'modelNamespace' | 'contextNamespace', label: string, hint?: string, placeholder?: string) => (
        <div className="field">
            <label htmlFor={field}>{label}</label>
            <input id={field} type="text" value={options[field]} placeholder={placeholder} spellCheck={false} onChange={e => set(field, e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { generate(); } }} />
            {problems[field] && <div className="problem">{problemText(problems[field]!)}</div>}
            {hint && !problems[field] && <div className="hint">{hint}</div>}
        </div>
    );
    const generate = () => {
        if (Object.keys(problems).length > 0 || busy || submitted.current) {
            return;
        }
        submitted.current = true;
        setError(undefined);
        api.postMessage({ type: 'generate', provider, connectionString, objects: objects.filter(o => selected.has(key(o))), options });
    };
    const root = options.rootNamespace.trim();
    const contextFolder = options.contextPath.trim() || options.entitiesPath.trim();

    return (
        <>
            <h1>{t('Options')}</h1>
            {text('contextName', t('DbContext name'))}
            {text('rootNamespace', t('Namespace'))}
            {text('entitiesPath', t('Entity types folder'), t('In the project'))}
            {text('modelNamespace', t('Entity types sub-namespace'), t('After the namespace; empty: {0}', folderNamespace(root, options.entitiesPath)))}
            {text('contextPath', t('DbContext folder'), t('Empty: the entity types folder'))}
            {text('contextNamespace', t('DbContext sub-namespace'), t('After the namespace; empty: {0}', folderNamespace(root, contextFolder)))}
            <div className="field">
                <label htmlFor="generate">{t('What to generate')}</label>
                <Select id="generate" value={options.generate} onChange={value => set('generate', value as GenerateWhat)} options={[
                    { value: 'all', label: t('DbContext and entity types') },
                    { value: 'dbcontext', label: t('DbContext only') },
                    { value: 'entities', label: t('Entity types only') },
                ]} />
            </div>
            <h2>{t('Naming and code')}</h2>
            <Check id="pluralize" label={t('Pluralize or singularize generated object names (English)')} checked={options.pluralize} onChange={value => set('pluralize', value)} />
            <Check id="database-names" label={t('Use table and column names directly from the database')} checked={options.useDatabaseNames} onChange={value => set('useDatabaseNames', value)} />
            <Check id="data-annotations" label={t('Use data annotation attributes to configure the model')} checked={options.dataAnnotations} onChange={value => set('dataAnnotations', value)}
                hint={t('Else everything is configured with the fluent API in OnModelCreating.')} />
            <Check id="nullable" label={t('Use nullable reference types')} checked={options.nullableReferences} onChange={value => set('nullableReferences', value)} />
            <Check id="connection-in-code" label={t('Include the connection string in the generated code')} checked={options.includeConnectionString} onChange={value => set('includeConnectionString', value)}
                hint={t('In OnConfiguring of the DbContext: it ends up in the repository, with a password if it has one.')} />
            {errorBox}
            <ButtonBar>
                {back('objects')}
                {cancel}
                <button className="action primary" disabled={Object.keys(problems).length > 0 || busy} onClick={generate}>{busy ? t('Generating...') : t('Generate')}</button>
            </ButtonBar>
        </>
    );
};
