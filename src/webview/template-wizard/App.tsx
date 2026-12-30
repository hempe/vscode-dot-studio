import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TemplateOption, WizardInit, WizardMessage, WizardRequest, WizardTemplate } from '../../types/templateWizard';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { useHostMessages } from '../shared/useHostMessages';
import { ButtonBar, WizardChooser, WizardRow } from '../shared/Wizard';

export interface WizardApi {
    postMessage(message: WizardRequest): void;
}

type Values = Record<string, string | boolean>;

/** Option values to start with: the template defaults, or the wizard's preference where the option allows it */
export function initialValues(template: WizardTemplate, preferred: Record<string, string>): Values {
    const values: Values = {};
    for (const option of template.options) {
        const preference = preferred[option.name];
        const usable = preference !== undefined && (option.type !== 'choice' || option.choices?.some(choice => choice.value === preference));
        const value = usable ? preference : option.defaultValue ?? '';
        values[option.name] = option.type === 'bool' ? value.toLowerCase() === 'true' : value;
    }
    return values;
}

/** The language as Visual Studio names it: templates say VB */
export function languageName(language: string): string {
    return language === 'VB' ? 'Visual Basic' : language;
}

const LANGUAGE_ORDER = ['C#', 'F#', 'VB'];

/** The languages of the templates, C# first as in Visual Studio */
export function templateLanguages(templates: readonly WizardTemplate[]): string[] {
    const rank = (language: string) => (LANGUAGE_ORDER.indexOf(language) + 1) || LANGUAGE_ORDER.length + 1;
    return [...new Set(templates.map(template => template.language).filter((language): language is string => !!language))]
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

function matches(template: WizardTemplate, search: string, category: string, language: string): boolean {
    if (category && template.tags[0] !== category) {
        return false;
    }
    // Templates without a language (Blank Solution) are there in every language
    if (language && template.language && template.language !== language) {
        return false;
    }
    const term = search.trim().toLowerCase();
    return !term || [template.name, template.shortName ?? '', template.description, ...template.tags].some(text => text.toLowerCase().includes(term));
}

const TemplateList: React.FC<{
    templates: WizardTemplate[];
    selectedId?: string;
    onSelect(template: WizardTemplate): void;
    onConfirm(template: WizardTemplate): void;
    showRecent: boolean;
}> = ({ templates, selectedId, onSelect, onConfirm, showRecent }) => {
    if (templates.length === 0) {
        return <div className="empty">{t('No templates match.')}</div>;
    }
    const recent = showRecent ? templates.filter(template => template.recent) : [];
    const rest = showRecent ? templates.filter(template => !template.recent) : templates;
    const row = (template: WizardTemplate) => (
        <WizardRow
            key={template.id}
            selected={template.id === selectedId}
            onSelect={() => onSelect(template)}
            onConfirm={() => onConfirm(template)}
            name={template.name}
            meta={[template.language && languageName(template.language), template.tags.join(', ')].filter(Boolean).join(' · ')}
        />
    );
    return (
        <>
            {recent.length > 0 && <div className="group">{t('Recently used')}</div>}
            {recent.map(row)}
            {recent.length > 0 && <div className="group">{t('All templates')}</div>}
            {rest.map(row)}
        </>
    );
};

const OptionField: React.FC<{ option: TemplateOption; value: string | boolean; onChange(value: string | boolean): void }> = ({ option, value, onChange }) => {
    const id = `option-${option.name}`;
    if (option.type === 'bool') {
        return (
            <div className="check">
                <input id={id} type="checkbox" checked={value === true} onChange={e => onChange(e.target.checked)} />
                <label htmlFor={id}>{option.label} <span className="meta">(--{option.name})</span></label>
            </div>
        );
    }
    return (
        <div className="field">
            <label htmlFor={id}>{option.name}</label>
            {option.type === 'choice'
                ? (
                    <Select id={id} value={String(value)} onChange={onChange}
                        options={(option.choices ?? []).map(choice => ({ value: choice.value, label: choice.description ? `${choice.value} - ${choice.description}` : choice.value }))} />
                )
                : <input id={id} type="text" value={String(value)} onChange={e => onChange(e.target.value)} />}
            <div className="hint">{option.label}</div>
        </div>
    );
};

/** Choices and switches first; text options (connection details and the like) under "More options" */
const OptionsForm: React.FC<{ template: WizardTemplate; values: Values; onChange(name: string, value: string | boolean): void }> = ({ template, values, onChange }) => {
    const main = template.options.filter(o => o.type === 'choice' || o.type === 'bool');
    const more = template.options.filter(o => o.type === 'text' || o.type === 'number');
    const field = (option: TemplateOption) => (
        <OptionField key={option.name} option={option} value={values[option.name] ?? ''} onChange={value => onChange(option.name, value)} />
    );
    return (
        <>
            {main.map(field)}
            {more.length > 0 && (
                <details>
                    <summary>{t('More options ({0})', more.length)}</summary>
                    {more.map(field)}
                </details>
            )}
        </>
    );
};

export const App: React.FC<{ api: WizardApi }> = ({ api }) => {
    const [init, setInit] = useState<WizardInit>();
    const [page, setPage] = useState<'choose' | 'configure'>('choose');
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('');
    const [language, setLanguage] = useState('');
    const [selected, setSelected] = useState<WizardTemplate>();
    const [name, setName] = useState('');
    const [location, setLocation] = useState('');
    const [locationEdited, setLocationEdited] = useState(false);
    const [values, setValues] = useState<Values>({});
    // New solution only: its name follows the project name until edited, like Visual Studio's
    const [solutionName, setSolutionName] = useState('');
    const [solutionNameEdited, setSolutionNameEdited] = useState(false);
    const [sameDirectory, setSameDirectory] = useState(false);
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    // Set when a create request is sent, before the host's `busy` message arrives: Enter and the button can fire again until then
    const submitted = useRef(false);

    useHostMessages<WizardMessage>({
        init: message => {
            setInit(message.payload);
            // The language used last; all of them when the templates have none of it
            const languages = templateLanguages(message.payload.templates);
            const preferred = message.payload.language ?? '';
            setLanguage(languages.includes(preferred) ? preferred : '');
        },
        busy: message => {
            setBusy(message.busy);
            if (!message.busy) {
                submitted.current = false;
            }
        },
        error: message => {
            setError(message.message);
            submitted.current = false;
        },
        folderPicked: message => {
            setLocation(message.path);
            setLocationEdited(true);
        },
    });
    useEffect(() => {
        api.postMessage({ type: 'ready' });
    }, [api]);

    const projectLocation = (projectName: string) => init?.newSolution ? init.location
        : init?.location ? `${init.location}/${projectName}` : projectName;

    const select = (template: WizardTemplate) => {
        if (!init) {
            return;
        }
        setSelected(template);
        setName(template.defaultName);
        setValues(initialValues(template, init.preferredValues));
        setError(undefined);
        if (!solutionNameEdited) {
            setSolutionName(template.defaultName);
        }
        if (!locationEdited) {
            setLocation(projectLocation(template.defaultName));
        }
    };

    const categories = useMemo(() => [...new Set((init?.templates ?? []).map(template => template.tags[0]).filter(Boolean))].sort(), [init]);
    const languages = useMemo(() => templateLanguages(init?.templates ?? []), [init]);
    const visible = useMemo(() => (init?.templates ?? []).filter(template => matches(template, search, category, language)), [init, search, category, language]);

    if (!init) {
        return <>{error ? <div className="error">{error}</div> : <p>{t('Loading templates...')}</p>}</>;
    }

    const isProject = init.kind === 'project';
    const nameMissing = selected?.needsName !== false && !name.trim();
    const create = () => {
        if (!selected || nameMissing || busy || submitted.current) {
            return;
        }
        submitted.current = true;
        setError(undefined);
        api.postMessage({
            type: 'create', templateId: selected.id, name: name.trim(), values,
            ...(isProject ? { location: location.trim() || projectLocation(name.trim()) } : {}),
            ...(init.newSolution ? { solutionName: solutionName.trim() || name.trim(), sameDirectory } : {}),
            ...(isProject && languages.length > 1 ? { language } : {}),
        });
    };

    const chooser = (
        <WizardChooser
            searchPlaceholder={t('Search templates')}
            search={search}
            onSearch={setSearch}
            categories={[{ value: '', label: t('All categories') }, ...categories.map(c => ({ value: c, label: c }))]}
            category={category}
            onCategory={setCategory}
            {...(isProject && languages.length > 1 ? {
                languages: [{ value: '', label: t('All languages') }, ...languages.map(l => ({ value: l, label: languageName(l) }))],
                language,
                onLanguage: setLanguage,
            } : {})}
            listLabel={t('Templates')}
            list={(
                <TemplateList
                    templates={visible}
                    selectedId={selected?.id}
                    onSelect={select}
                    onConfirm={template => { select(template); if (isProject) { setPage('configure'); } }}
                    showRecent={isProject && !search && !category}
                />
            )}
            details={selected ? (
                <>
                    <h2>{selected.name}</h2>
                    <div className="description">{selected.description}</div>
                </>
            ) : (
                <div className="description">{t('Select a template to see what it creates.')}</div>
            )}
        />
    );

    const nameField = selected?.needsName !== false && (
        <div className="field">
            <label htmlFor="name">{isProject ? t('Project name') : t('Name')}</label>
            <input
                id="name"
                type="text"
                value={name}
                onChange={e => {
                    setName(e.target.value);
                    if (isProject && !locationEdited) {
                        setLocation(projectLocation(e.target.value.trim()));
                    }
                    if (init.newSolution && !solutionNameEdited) {
                        setSolutionName(e.target.value);
                    }
                }}
                onKeyDown={e => { if (e.key === 'Enter' && (!isProject || page === 'configure')) { create(); } }}
            />
        </div>
    );

    const errorBox = error && <div className="error" role="alert">{error}</div>;
    const cancel = <button className="action" onClick={() => api.postMessage({ type: 'cancel' })}>{t('Cancel')}</button>;

    if (!isProject) {
        return (
            <>
                <h1>{init.title}</h1>
                {chooser}
                {selected && (
                    <>
                        {nameField}
                        <OptionsForm template={selected} values={values} onChange={(option, value) => setValues(v => ({ ...v, [option]: value }))} />
                    </>
                )}
                {errorBox}
                <ButtonBar>
                    {cancel}
                    <button className="action primary" disabled={!selected || nameMissing || busy} onClick={create}>{busy ? t('Adding...') : t('Add')}</button>
                </ButtonBar>
            </>
        );
    }

    if (page === 'choose' || !selected) {
        return (
            <>
                <h1>{init.title}</h1>
                {chooser}
                {errorBox}
                <ButtonBar>
                    {cancel}
                    <button className="action primary" disabled={!selected} onClick={() => setPage('configure')}>{t('Next')}</button>
                </ButtonBar>
            </>
        );
    }

    return (
        <>
            <h1>{t('Configure your new project')}</h1>
            <h2>{selected.name}</h2>
            {nameField}
            <div className="field">
                <label htmlFor="location">{t('Location')}</label>
                {init.newSolution ? (
                    <div className="toolbar">
                        <input id="location" type="text" value={location} onChange={e => { setLocation(e.target.value); setLocationEdited(true); }} />
                        <button className="action" onClick={() => api.postMessage({ type: 'browseFolder', current: location })}>{t('Browse...')}</button>
                    </div>
                ) : (
                    <input id="location" type="text" value={location} onChange={e => { setLocation(e.target.value); setLocationEdited(true); }} />
                )}
                <div className="hint">{init.newSolution ? t('The folder the solution goes in') : t('Relative to the solution folder')}</div>
            </div>
            {init.newSolution && (
                <>
                    <div className="field">
                        <label htmlFor="solution-name">{t('Solution name')}</label>
                        <input id="solution-name" type="text" value={sameDirectory ? name : solutionName} disabled={sameDirectory}
                            onChange={e => { setSolutionName(e.target.value); setSolutionNameEdited(true); }} />
                    </div>
                    <div className="check">
                        <input id="same-directory" type="checkbox" checked={sameDirectory} onChange={e => setSameDirectory(e.target.checked)} />
                        <label htmlFor="same-directory">{t('Place solution and project in the same directory')}</label>
                    </div>
                </>
            )}
            <OptionsForm template={selected} values={values} onChange={(option, value) => setValues(v => ({ ...v, [option]: value }))} />
            {errorBox}
            <ButtonBar>
                <button className="action" disabled={busy} onClick={() => setPage('choose')}>{t('Back')}</button>
                {cancel}
                <button className="action primary" disabled={nameMissing || busy} onClick={create}>{busy ? t('Creating...') : t('Create')}</button>
            </ButtonBar>
        </>
    );
};
