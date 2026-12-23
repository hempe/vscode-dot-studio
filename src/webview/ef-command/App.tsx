import React, { useEffect, useRef, useState } from 'react';
import {
    EfFieldProblem, EfFormCommand, EfFormInit, EfFormMessage, EfFormMigration, EfFormRequest, EfFormValues, INITIAL, efFormProblems, needsMigrations, takesConnection,
} from '../../types/commands/efForm';
import { Select } from '../shared/Select';
import { ButtonBar } from '../shared/Wizard';
import { t } from '../shared/i18n';

export interface EfFormApi {
    postMessage(message: EfFormRequest): void;
}

const TITLES: Readonly<Record<EfFormCommand, () => string>> = {
    addMigration: () => t('Add Migration'),
    enableMigrations: () => t('Enable Migrations'),
    removeMigration: () => t('Remove Migration'),
    updateDatabase: () => t('Update Database'),
    generateScript: () => t('Generate SQL Script'),
    listMigrations: () => t('List Migrations'),
    bundleMigrations: () => t('Bundle Migrations'),
    optimizeDbContext: () => t('Optimize DbContext'),
    dropDatabase: () => t('Drop Database'),
};

/** What each command does, under the title (Visual Studio's Package Manager Console command it stands for) */
const NOTES: Readonly<Record<EfFormCommand, () => string>> = {
    addMigration: () => t('Scaffolds a migration with the changes of the model since the last one (Add-Migration).'),
    enableMigrations: () => t('Writes the migrations configuration class into the project, which EF6 needs before the first migration (Enable-Migrations).'),
    removeMigration: () => t('Deletes the files of the last migration (Remove-Migration).'),
    updateDatabase: () => t('Applies the migrations up to the target to the database, or reverts the later ones (Update-Database).'),
    generateScript: () => t('Generates the SQL of the migrations between From and To, for deployments (Script-Migration).'),
    listMigrations: () => t('Lists the migrations and whether the database has them (Get-Migration).'),
    bundleMigrations: () => t('Builds an executable that applies the migrations where the SDK and the source are not (Bundle-Migration).'),
    optimizeDbContext: () => t('Generates the compiled model of the DbContext, for a faster start with large models (Optimize-DbContext).'),
    dropDatabase: () => t('Deletes the database of the DbContext; Run asks first, naming it (Drop-Database).'),
};

const problemText = (problem: EfFieldProblem) => {
    switch (problem) {
        case 'empty': return t('Enter a name');
        case 'notClassName': return t('Use letters, digits and underscores, not starting with a digit (the name becomes a class name)');
        case 'outside': return t('Enter a folder inside the project');
        case 'notNamespace': return t('Enter a namespace (names separated by dots) or nothing');
        case 'noProject': return t('Pick a project');
    }
};

const Check: React.FC<{ id: string; label: string; checked: boolean; onChange(checked: boolean): void; hint?: string }> = ({ id, label, checked, onChange, hint }) => (
    <div className="check">
        <input id={id} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
        <div><label htmlFor={id}>{label}</label>{hint && <div className="hint">{hint}</div>}</div>
    </div>
);

const migrationLabel = (m: EfFormMigration) => m.applied === true ? t('{0} (applied)', m.name) : m.applied === false ? t('{0} (not applied)', m.name) : m.name;

/** Entity Framework > <command>...: the form of a command, prefilled; Run (or Enter) runs it, the command line is shown below */
export const App: React.FC<{ api: EfFormApi }> = ({ api }) => {
    const [init, setInit] = useState<EfFormInit>();
    const [values, setValues] = useState<EfFormValues>();
    const [contexts, setContexts] = useState<{ loading: boolean; list: readonly string[]; error?: string }>({ loading: false, list: [] });
    const [migrations, setMigrations] = useState<{ loading: boolean; list: readonly EfFormMigration[]; error?: string }>({ loading: false, list: [] });
    const [line, setLine] = useState('');
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const submitted = useRef(false);

    useEffect(() => {
        const listener = (event: MessageEvent<EfFormMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'init':
                    setInit(message.payload);
                    setValues(message.payload.values);
                    break;
                case 'contexts':
                    setContexts({ loading: message.loading, list: message.contexts, error: message.error });
                    if (!message.loading) {
                        setValues(current => current && { ...current, context: message.context });
                    }
                    break;
                case 'migrations':
                    setMigrations({ loading: message.loading, list: message.migrations, error: message.error });
                    break;
                case 'commandLine':
                    setLine(message.text);
                    break;
                case 'browsed':
                    setValues(current => {
                        if (!current) {
                            return current;
                        }
                        const next = { ...current, output: message.path };
                        setLine('');
                        api.postMessage({ type: 'change', values: next });
                        return next;
                    });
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

    if (!init || !values) {
        return <>{error ? <div className="error" role="alert">{error}</div> : <p>{t('Reading the project...')}</p>}</>;
    }

    const command = init.command;
    const ef6 = values.tool === 'ef6';
    const problems = efFormProblems(command, values);
    const set = (change: Partial<EfFormValues>) => {
        const next = { ...values, ...change };
        setValues(next);
        setLine('');
        api.postMessage({ type: 'change', values: next });
    };
    const runIt = () => {
        if (Object.keys(problems).length > 0 || busy || submitted.current || !line) {
            return;
        }
        submitted.current = true;
        setError(undefined);
        api.postMessage({ type: 'run', values });
    };
    const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { runIt(); } };
    const text = (field: 'name' | 'outputDir' | 'namespace' | 'connection' | 'connectionProvider' | 'output' | 'migrationsDir', label: string, hint?: string, placeholder?: string, extra?: React.ReactNode) => (
        <div className="field">
            <label htmlFor={field}>{label}</label>
            <div style={{ display: 'flex', gap: 8 }}>
                <input id={field} type="text" style={{ flex: 1 }} value={values[field]} placeholder={placeholder} spellCheck={false}
                    autoFocus={field === 'name'} onChange={e => set({ [field]: e.target.value })} onKeyDown={onEnter} />
                {extra}
            </div>
            {problems[field] && <div className="problem">{problemText(problems[field])}</div>}
            {hint && !problems[field] && <div className="hint">{hint}</div>}
        </div>
    );
    const check = (field: 'force' | 'ignoreChanges' | 'idempotent' | 'selfContained' | 'auto', label: string, hint?: string) => (
        <Check id={field} label={label} checked={values[field]} onChange={checked => set({ [field]: checked })} hint={hint} />
    );
    const select = (id: string, label: string, value: string, options: readonly { value: string; label: string }[], onChange: (value: string) => void, hint?: React.ReactNode) => (
        <div className="field">
            <label htmlFor={id}>{label}</label>
            <Select id={id} value={value} options={options} onChange={onChange} disabled={busy} />
            {hint && <div className="hint">{hint}</div>}
        </div>
    );

    const projects = init.projects[values.tool];
    const projectOptions = (projects.some(p => p.path === values.project) ? projects : [{ path: values.project, name: init.projectName }, ...projects])
        .map(p => ({ value: p.path, label: p.name }));
    const startupOptions = [{ value: '', label: t('(none: the DbContext project starts itself)') }, ...init.startupProjects.map(p => ({ value: p.path, label: p.name }))];
    const contextLabel = ef6 && command !== 'enableMigrations' ? t('Migrations configuration') : t('DbContext');
    const browse = <button className="action" disabled={busy} onClick={() => api.postMessage({ type: 'browse', values })}>{t('Browse...')}</button>;

    const migrationOptions = migrations.list.map(m => ({ value: m.id, label: migrationLabel(m) }));
    const migrationsHint = migrations.loading ? t('Reading the migrations...') : migrations.error;

    return (
        <>
            <h1>{t('{0}: {1}', TITLES[command](), init.projectName)}</h1>
            <p className="note">{NOTES[command]()}</p>
            {init.tools.length > 1 && select('tool', t('Entity Framework'), values.tool,
                [{ value: 'core', label: t('Entity Framework Core (dotnet ef)') }, { value: 'ef6', label: t('Entity Framework 6 (ef6)') }],
                tool => set({ tool: tool as EfFormValues['tool'], context: '' }),
                t('The project references both: which one runs the command.'))}
            {select('project', t('DbContext project'), values.project, projectOptions, project => set({ project, context: '' }))}
            {select('startupProject', t('Startup project'), values.startupProject, startupOptions, startupProject => set({ startupProject }),
                ef6 ? t('Its App.config or Web.config has the connection strings.') : t('It supplies the configuration and services (the connection string).'))}
            {contexts.loading
                ? <div className="field"><span>{contextLabel}</span><span className="hint" style={{ margin: 0 }}>{ef6 ? t('Looking for classes...') : t('Looking for DbContexts...')}</span></div>
                : contexts.list.length > 1
                    ? select('context', contextLabel, values.context, contexts.list.map(c => ({ value: c, label: c })), context => set({ context }))
                    : <div className="field"><span>{contextLabel}</span><span>{contexts.list[0] ?? (contexts.error || t('(none found)'))}</span></div>}

            {command === 'addMigration' && <>
                {text('name', t('Migration name'), undefined, t('AddCustomerTable'))}
                {!ef6 && text('outputDir', t('Output folder'), t('In the project; empty: Migrations'))}
                {!ef6 && text('namespace', t('Namespace'), t('Empty: from the project and the folder'))}
                {ef6 && check('force', t('Re-scaffold the migration'), t('Overwrites the migration of this name when it is the last one (-Force).'))}
                {ef6 && check('ignoreChanges', t('Ignore model changes'), t('An empty migration, for a database that already has the model (-IgnoreChanges).'))}
            </>}
            {command === 'enableMigrations' && <>
                {text('migrationsDir', t('Migrations folder'), t('In the project; empty: Migrations'))}
                {check('auto', t('Automatic migrations'), t('Changes of the model are applied without a migration (-EnableAutomaticMigrations).'))}
                {check('force', t('Overwrite the configuration'), t('When the project already has one (-Force).'))}
            </>}
            {command === 'removeMigration' && check('force', t('Revert it when it is applied'), t('Runs its Down method on the database first (-Force); else removing an applied migration fails.'))}
            {command === 'updateDatabase' && <>
                {select('target', t('Target migration'), values.target,
                    [{ value: '', label: t('(last migration)') }, ...migrationOptions, { value: INITIAL, label: t('(initial: revert all migrations)') }],
                    target => set({ target }), migrationsHint || t('An earlier migration reverts the later ones: Run asks first.'))}
                {ef6 && check('force', t('Allow data loss'), t('For automatic migrations that drop columns or tables (-Force).'))}
            </>}
            {command === 'generateScript' && <>
                {select('from', t('From'), values.from, [{ value: INITIAL, label: t('(initial: the empty database)') }, ...migrationOptions], from => set({ from }),
                    migrationsHint || t('The script starts after this migration.'))}
                {select('to', t('To'), values.to, [{ value: '', label: t('(last migration)') }, ...migrationOptions], to => set({ to }), t('The script ends with this migration.'))}
                {ef6
                    ? <p className="hint">{values.from === INITIAL ? t('From (initial), EF6 writes an idempotent script: it checks the migrations history before each migration.') : t('EF6 writes an idempotent script only from (initial).')}</p>
                    : check('idempotent', t('Idempotent'), t('Checks before each migration whether the database has it: for a database at any migration (SQLite cannot).'))}
                {text('output', t('Output file'), t('Empty: the script opens in an unsaved editor.'), undefined, browse)}
            </>}
            {command === 'bundleMigrations' && <>
                {select('runtime', t('Target runtime'), values.runtime,
                    [{ value: '', label: t('This machine ({0})', init.thisRuntime) }, ...init.runtimes.map(r => ({ value: r, label: r }))], runtime => set({ runtime }))}
                {check('selfContained', t('Self-contained'), t('The bundle brings the .NET runtime along (larger; nothing to install where it runs).'))}
                {text('output', t('Output file'), t('An existing file is replaced.'), undefined, browse)}
            </>}
            {command === 'optimizeDbContext' && <>
                {text('outputDir', t('Output folder'), t('In the project'))}
                {text('namespace', t('Namespace'), t('Empty: from the project and the folder'))}
            </>}
            {takesConnection(command, values.tool) && <>
                {text('connection', t('Connection string'), t("Optional; empty: the startup project's. Kept on this machine, not in the repository."))}
                {ef6 && text('connectionProvider', t('Provider'), t('The provider invariant name of the connection string.'), 'System.Data.SqlClient')}
            </>}
            {needsMigrations(command) && migrations.list.length === 0 && !migrations.loading && !migrations.error && <p className="hint">{t('No migrations found yet.')}</p>}

            <h2>{t('Command line')}</h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <pre id="command-line" aria-label={t('Command line')} style={{ flex: 1, margin: 0, padding: '6px 8px', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
                    background: 'var(--vscode-textCodeBlock-background)', fontFamily: 'var(--vscode-editor-font-family)', userSelect: 'text' }}>{line || t('Preparing the command line...')}</pre>
                <button className="action" disabled={!line} onClick={() => api.postMessage({ type: 'copy', text: line })}>{t('Copy')}</button>
            </div>
            {error && <div className="error" role="alert">{error}</div>}
            <ButtonBar>
                <button className="action" disabled={busy} onClick={() => api.postMessage({ type: 'cancel' })}>{t('Cancel')}</button>
                <button className="action primary" disabled={Object.keys(problems).length > 0 || busy || !line} onClick={runIt}>{busy ? t('Running...') : t('Run')}</button>
            </ButtonBar>
        </>
    );
};
